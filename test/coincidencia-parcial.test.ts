// Una coincidencia parcial no reemplaza a lo que se pidió (#112): pedir "Clase 1" no abre la 10, ni
// "Contabilidad I" da el programa de CONTABILIDAD INTERNACIONAL. Programas y clases de consulta usan
// nombres.ts (más casos en materia-nombre.test.ts) y acá van como control. Sin red: todo sintético.
import { describe, expect, it, vi } from 'vitest';
import { WebCampus } from '../src/sources/webcampus/index.js';
import { registerMaterialesTools } from '../src/tools/materiales.js';
import { registerWebCampusTools } from '../src/tools/webcampus.js';

// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2030-01-01T00:00' }) } }));
// Guardar no escribe en la compu: alcanza con saber qué archivo se iba a guardar.
vi.mock('../src/net/open-browser.js', async (original) => ({ ...(await original<object>()), guardarEnSalida: async (nombre: string) => `/tmp/${nombre}` }));

type Tool = (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const PERM = new Set(['webcampus.leer']) as never;
const registrar = (fn: (server: never) => void) => {
  const tools: Record<string, Tool> = {};
  fn({ registerTool: (n: string, _c: unknown, h: Tool) => { tools[n] = h; } } as never);
  return tools;
};

describe('apuntes', () => {
  const pedir = async (tool: string, nombres: string[], pedido: string) => {
    const bajarArchivo = vi.fn(async (_ruta: string) => new TextEncoder().encode('texto'));
    const wc = { cursada: async () => ({ aulas: [{ idAula: '1', materia: 'M', links: { apuntesTeams: 'https://uadeeduar.sharepoint.com/sites/x/a' } }] }) };
    const listar = async () => nombres.map((nombre) => ({ nombre, tipo: 'archivo', ruta: `/${nombre}` }));
    const tools = registrar((s) => registerMaterialesTools(s, PERM, wc as never, { listar, bajarArchivo } as never));
    const r = await tools[tool]!({ idAula: '1', read: pedido, file: pedido });
    const texto = r.content[0]!.text;
    return { texto, isError: r.isError === true, archivo: r.isError ? undefined : JSON.parse(texto).archivo as string, bajados: bajarArchivo.mock.calls.length };
  };

  describe.each(['webcampus_course_materials', 'webcampus_save_material'])('%s', (tool) => {
    it.each<[string, string[], string]>([
      ['Clase 1', ['Clase 10 - Grafos.txt', 'Clase 1 - Lógica.txt'], 'Clase 1 - Lógica.txt'],
      ['grafos', ['Clase 10 - Grafos.txt', 'Clase 1 - Lógica.txt'], 'Clase 10 - Grafos.txt'],
      ['graf', ['Clase 10 - Grafos.txt', 'Clase 1 - Lógica.txt'], 'Clase 10 - Grafos.txt'],
      ['clase 1 logica', ['Clase 10 - Lógica.txt', 'Clase_1 - Lógica.txt'], 'Clase_1 - Lógica.txt'],
      ['Tema A', ['Tema B.txt', 'Tema A.txt'], 'Tema A.txt'],
    ])('"%s" en %j abre %s', async (pedido, nombres, esperado) => {
      expect((await pedir(tool, nombres, pedido)).archivo).toBe(esperado);
    });

    it.each<[string, string[]]>([
      ['Clase 1', ['Clase 10 - Grafos.txt', 'Clase 11.txt']],
      ['Clase 1', ['Clase 10 - TP 1.txt']],
      ['practica 2', ['Clase 2 - Práctica 1.txt']],
      ['Tema A', ['Tema B.txt']],
      ['...', ['Clase 1.txt']],
    ])('"%s" no abre ninguno de %j: dice que no está y los nombra', async (pedido, nombres) => {
      const r = await pedir(tool, nombres, pedido);
      expect(r.isError).toBe(true);
      expect(r.texto).toContain(`No encontré "${pedido}"`);
      expect(r.texto).toContain(nombres[0]);
      expect(r.bajados).toBe(0);
    });

    it('si coincide más de uno, los lista y no abre ninguno', async () => {
      const r = await pedir(tool, ['Clase 1 - Lógica.txt', 'Clase 10 - Grafos.txt', 'Clase 1 - Ejercicios.txt'], 'clase 1');
      expect(r.isError).toBe(true);
      expect(r.texto).toMatch(/coincide con varios archivos: Clase 1 - Lógica\.txt; Clase 1 - Ejercicios\.txt\./);
      expect(r.texto).not.toContain('Grafos');
      expect(r.bajados).toBe(0);
    });

    it('el nombre exacto gana siempre, con o sin la extensión', async () => {
      const nombres = ['Clase 1 - Lógica.txt', 'Copia de Clase 1.txt', 'Clase 1.txt'];
      expect((await pedir(tool, nombres, 'clase 1.txt')).archivo).toBe('Clase 1.txt');
      expect((await pedir(tool, nombres, 'Clase 1')).archivo).toBe('Clase 1.txt');
    });
  });
});

describe('programas (control)', () => {
  const programa = async (materia: string, subject: string) => {
    const wc = {
      historial: async () => ({ carrera: 'CARRERA FICTICIA', materias: [{ codigo: '9.9.001', nombre: materia }] }),
      programa: async (codigo: string) => ({ codigo, modalidad: 'presencial', link: 'x', texto: 'PROGRAMA DE OTRA' }),
    };
    const tools = registrar((s) => registerWebCampusTools(s, PERM, wc as never));
    return (await tools.webcampus_course_program!({ subject, modality: 'presencial' })).content[0]!.text;
  };

  it.each([
    ['Contabilidad I', 'CONTABILIDAD INTERNACIONAL'], ['Inglés I', 'INGLÉS II'],
    ['Matemática I', 'MATEMÁTICA III'], ['Biología I', 'MICROBIOLOGÍA INDUSTRIAL DE LOS ALIMENTOS'],
  ])('"%s" no devuelve %s', async (subject, otra) => {
    const r = await programa(otra, subject);
    expect(r).toContain('no está en tu plan');
    expect(r).not.toContain('PROGRAMA DE OTRA');
  });

  it('"Programación I" con solo TALLER DE PROGRAMACIÓN I avisa que la coincidencia es parcial', async () => {
    const r = JSON.parse(await programa('TALLER DE PROGRAMACIÓN I', 'Programación I'));
    expect(r.codigo).toBe('9.9.001');
    expect(r.coincidencia).toContain('no es el nombre entero');
  });
});

describe('clases de consulta (control)', () => {
  const consultas = (materias: string[], pedido: string) => {
    const html = `<form><select name="a$ddlCarrera"><option value="9">CARRERA FICTICIA</option></select><select name="a$ddlMateria">${materias.map((m) => `<option value="${m.split(' - ')[0]}">${m}</option>`).join('')}</select></form>`;
    return new WebCampus({ get: async () => ({ html }), postback: async () => ({ html }) } as never).clasesDeConsulta(pedido);
  };

  it('"Cálculo I" cuando solo está CÁLCULO II dice que no está', async () => {
    const r = await consultas(['9.9.022 - CÁLCULO II', '9.9.024 - MATEMÁTICA DISCRETA'], 'Cálculo I');
    expect(r.materia).toBeUndefined();
    expect(r.aviso).toContain('no está entre las materias');
  });

  it('"matemática" con varias que coinciden las lista y no elige una', async () => {
    const r = await consultas(['9.9.038 - MATEMÁTICA EMPRESARIAL I', '9.9.039 - MATEMÁTICA EMPRESARIAL II', '9.9.024 - MATEMÁTICA DISCRETA'], 'matemática');
    expect(r.materia).toBeUndefined();
    expect(r.aviso).toMatch(/coincide con varias.*EMPRESARIAL I;.*EMPRESARIAL II;.*DISCRETA/);
  });
});
