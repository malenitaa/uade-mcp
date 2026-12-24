// La materia nombrada como la dice el alumno ("Matemática Empresarial 2", sin la coma, sin el
// artículo) contra el nombre que tiene el sistema, en el programa, los exámenes previos y las clases
// de consulta. Y lo que no puede pasar: que un nombre parecido elija otra materia sin decirlo.
import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebCampus } from '../src/sources/webcampus/index.js';
import type { WebCampusClient } from '../src/sources/webcampus/client.js';
import { coincide } from '../src/sources/webcampus/previos.js';
import { buscarMateria } from '../src/sources/webcampus/programas.js';
import { registerWebCampusTools } from '../src/tools/webcampus.js';

// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2030-01-01T00:00' }) } }));

const materias = (filas: [string, string][]) => filas.map(([codigo, nombre]) => ({ codigo, nombre }));
const PLAN = materias([
  ['3.1.038', 'MATEMÁTICA EMPRESARIAL I'], ['3.1.039', 'MATEMÁTICA EMPRESARIAL II'], ['2.1.172', 'LENGUAJE, LÓGICA Y ARGUMENTACIÓN'],
  ['1.3.067', 'INTRODUCCIÓN A LA CONTABILIDAD'], ['1.2.001', 'MARKETING'], ['1.2.002', 'MARKETING DIGITAL'],
]);
const PROGRAMACIONES = materias([['9.9.001', 'PROGRAMACIÓN I'], ['9.9.002', 'PROGRAMACIÓN II'], ['9.9.003', 'PROGRAMACIÓN III'], ['9.9.008', 'PROGRAMACIÓN VIII']]);
const COMO_LA_DICE: [string, string][] = [
  ['Matemática Empresarial 2', '3.1.039'], ['matematica empresarial 1', '3.1.038'],
  ['lenguaje logica y argumentacion', '2.1.172'], ['introducción a contabilidad', '1.3.067'],
];

// webcampus_course_program sobre un plan dado; el programa que "publica UADE" es el del código pedido.
async function programa(plan: { codigo: string; nombre: string }[], subject: string): Promise<string> {
  let h!: (a: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;
  const server = { registerTool: (n: string, _c: unknown, cb: typeof h) => { if (n === 'webcampus_course_program') h = cb; } } as unknown as McpServer;
  const wc = {
    historial: async () => ({ carrera: 'CARRERA FICTICIA', materias: plan }),
    programa: async (codigo: string) => ({ codigo, modalidad: 'presencial', link: 'x', texto: 'programa' }),
  };
  registerWebCampusTools(server, new Set(['webcampus.leer']) as never, wc as never);
  return (await h({ subject, modality: 'presencial' })).content[0]!.text;
}
const enPrevios = (plan: { codigo: string; nombre: string }[], consulta: string) =>
  plan.filter((m) => coincide({ sede: '', codigo: m.codigo, materia: m.nombre, fecha: null, hora: null, aula: null, clase: null, docentes: [] }, consulta)).map((m) => m.codigo);

describe('la materia como la dice el alumno', () => {
  it.each(COMO_LA_DICE)('programa: %s → %s', async (subject, codigo) => {
    expect(await programa(PLAN, subject)).toContain(`"codigo":"${codigo}"`);
  });

  it.each(COMO_LA_DICE)('previos: %s → solo %s', (consulta, codigo) => {
    expect(enPrevios(PLAN, consulta)).toEqual([codigo]);
  });
});

describe('números y romanos: del 1 al 10 son I a X, como palabra entera', () => {
  it.each([['programación 1', '9.9.001'], ['programación 2', '9.9.002'], ['Programacion 3', '9.9.003'], ['programación 8', '9.9.008'], ['programación ii', '9.9.002']])('%s → solo %s, en programa y en previos', (consulta, codigo) => {
    expect(buscarMateria(PROGRAMACIONES, consulta).map((m) => m.codigo)).toEqual([codigo]);
    expect(enPrevios(PROGRAMACIONES, consulta)).toEqual([codigo]);
  });

  it('un número que no está no encuentra el de al lado', () => {
    const sinLaUno = PROGRAMACIONES.slice(1);
    for (const consulta of ['programación 1', 'programación i', 'programación 4', 'programación 11']) {
      expect(buscarMateria(sinLaUno, consulta), consulta).toEqual([]);
      expect(enPrevios(sinLaUno, consulta), consulta).toEqual([]);
    }
  });

  it('en un nombre que ya trae el número en cifras también coincide', () => {
    expect(buscarMateria(materias([['9.9.010', 'TALLER 2'], ['9.9.011', 'TALLER 3']]), 'taller ii').map((m) => m.codigo)).toEqual(['9.9.010']);
  });
});

describe('lo que no puede pasar: elegir en silencio una materia parecida', () => {
  it('"contabilidad 1" o "contabilidad i" no es CONTABILIDAD INTERNACIONAL: dice que no está en el plan', async () => {
    const plan = materias([['1.3.090', 'CONTABILIDAD INTERNACIONAL']]);
    for (const subject of ['contabilidad 1', 'Contabilidad I']) {
      expect(buscarMateria(plan, subject), subject).toEqual([]);
      expect(await programa(plan, subject), subject).toMatch(/no está en tu plan/);
    }
  });

  it('"inglés 1" no es INGLÉS II', () => {
    expect(buscarMateria(materias([['2.2.002', 'INGLÉS II']]), 'inglés 1')).toEqual([]);
  });

  it('una sola que coincide en parte: da su programa y dice que no es el nombre entero', async () => {
    const r = JSON.parse(await programa(materias([['3.1.039', 'MATEMÁTICA EMPRESARIAL II'], ['1.2.001', 'MARKETING']]), 'matemática 2'));
    expect(r.codigo).toBe('3.1.039');
    expect(r.coincidencia).toMatch(/"matemática 2" no es el nombre entero.*3\.1\.039 MATEMÁTICA EMPRESARIAL II/);
  });

  it('el nombre entero, dicho con número o sin artículos, no lleva ese aviso', async () => {
    for (const [subject] of COMO_LA_DICE) expect(JSON.parse(await programa(PLAN, subject)).coincidencia, subject).toBeUndefined();
  });

  it('el nombre exacto gana aunque otra materia lo contenga', async () => {
    expect(buscarMateria(PLAN, 'marketing').map((m) => m.codigo)).toEqual(['1.2.001']);
    expect(await programa(PLAN, 'Marketing')).toContain('"codigo":"1.2.001"');
  });

  it('si coinciden varias, la respuesta las lista con su código y no elige', async () => {
    const r = await programa(PLAN, 'matemática empresarial');
    expect(r).toMatch(/coincide con varias materias de tu plan: 3\.1\.038 MATEMÁTICA EMPRESARIAL I; 3\.1\.039 MATEMÁTICA EMPRESARIAL II/);
    expect(r).not.toContain('"codigo"');
  });
});

describe('clases de consulta: el mismo comparador', () => {
  const pagina = (opciones: [string, string][]) => `<html><body><form><input type="hidden" name="__VIEWSTATE" value="vs" />
<select name="ctl00$ContentPlaceHolderMain$ddlCarrera"><option value="0">[Seleccione una Carrera]</option><option selected="selected" value="999">CARRERA FICTICIA</option></select>
<select name="ctl00$ContentPlaceHolderMain$ddlMateria"><option value="0">[Seleccione una Materia]</option>${opciones.map(([id, nombre]) => `<option value="${id}">${id} - ${nombre}</option>`).join('')}</select>
</form></body></html>`;
  const consultas = (opciones: [string, string][]) => {
    const html = pagina(opciones);
    const postback = vi.fn(async () => ({ html }));
    return { postback, wc: new WebCampus({ get: async () => ({ html }), postback } as unknown as WebCampusClient) };
  };
  const elegida = (postback: ReturnType<typeof consultas>['postback']) => (postback.mock.calls[1] as unknown as [string, Record<string, string>])?.[1]['ctl00$ContentPlaceHolderMain$ddlMateria'];
  const CALCULOS: [string, string][] = [['9.9.021', 'CÁLCULO I'], ['9.9.022', 'CÁLCULO II'], ['9.9.023', 'CÁLCULO, ÁLGEBRA Y GEOMETRÍA']];

  it('"cálculo 2" abre CÁLCULO II', async () => {
    const { wc, postback } = consultas(CALCULOS);
    expect((await wc.clasesDeConsulta('cálculo 2')).materia).toBe('9.9.022 - CÁLCULO II');
    expect(elegida(postback)).toBe('9.9.022');
  });

  it('"calculo algebra geometria", sin coma ni "y", abre la suya', async () => {
    const { wc } = consultas(CALCULOS);
    expect((await wc.clasesDeConsulta('calculo algebra geometria')).materia).toBe('9.9.023 - CÁLCULO, ÁLGEBRA Y GEOMETRÍA');
  });

  it('"cálculo 1" con solo CÁLCULO II dice que no está y no abre ninguna', async () => {
    const { wc, postback } = consultas(CALCULOS.slice(1));
    const r = await wc.clasesDeConsulta('cálculo 1');
    expect(r.aviso).toContain('no está entre las materias');
    expect(r.materia).toBeUndefined();
    expect(postback).toHaveBeenCalledTimes(1);
  });

  it('"cálculo", que coincide con tres, las lista y no abre ninguna', async () => {
    const { wc, postback } = consultas(CALCULOS);
    const r = await wc.clasesDeConsulta('cálculo');
    expect(r.aviso).toMatch(/coincide con varias.*9\.9\.021 - CÁLCULO I; 9\.9\.022 - CÁLCULO II; 9\.9\.023 - CÁLCULO, ÁLGEBRA Y GEOMETRÍA/);
    expect(r.materia).toBeUndefined();
    expect(postback).toHaveBeenCalledTimes(1);
  });

  it('"geometría", que coincide en parte con una sola, la abre y dice que no es el nombre entero', async () => {
    const { wc } = consultas(CALCULOS);
    const r = await wc.clasesDeConsulta('geometría');
    expect(r.materia).toBe('9.9.023 - CÁLCULO, ÁLGEBRA Y GEOMETRÍA');
    expect(r.aviso).toMatch(/"geometría" no es el nombre entero/);
    expect((await wc.clasesDeConsulta('cálculo 2')).aviso).toBeUndefined();
  });

  it('por código sigue abriendo esa materia', async () => {
    const { wc } = consultas(CALCULOS);
    expect((await wc.clasesDeConsulta('9.9.021')).materia).toBe('9.9.021 - CÁLCULO I');
  });
});
