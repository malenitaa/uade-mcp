import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import writeXlsxFile from 'write-excel-file/node';
// La copia local cifrada no se toca desde los tests; se anota por cuánto tiempo se guardaría cada respuesta.
const guardado = vi.hoisted(() => ({ ttl: 0 }));
vi.mock('../src/cache/cache.js', () => ({
  TTL: { corto: 3, medio: 12, dia: 24, semana: 168, mes: 720, fallo: 1 },
  cache: { get: async (_k: string, ttl: number, fn: () => Promise<unknown>, ttlDe?: (v: unknown) => number) => {
    const value = await fn();
    if (ttlDe) guardado.ttl = Math.min(ttl, ttlDe(value)); // la de los cronogramas
    return { value, actualizado: '2026-12-21T00:00' };
  } },
}));
import { registerPiaTools } from '../src/tools/pia.js';
import { registerWebCampusTools } from '../src/tools/webcampus.js';
import { WebCampus } from '../src/sources/webcampus/index.js';
import { SessionExpiredError } from '../src/net/session.js';

type Fila = [codigo: string, fecha: string, clase: string, sede?: string];
const t = (value: string) => ({ value });
const excel = async (filas: Fila[]) => new Uint8Array(await (writeXlsxFile([
  [t('EXÁMENES PREVIOS')],
  ['SEDE', 'CÓDIGO', 'MATERIA', 'FECHA', 'HORARIO', 'AULA', 'CLASE', 'DOCENTES'].map(t),
  ...filas.map(([codigo, fecha, clase, sede = 'SEDE UNO']) => [sede, codigo, `MATERIA ${codigo}`, fecha, '12:30', 'A/C', clase, ''].map(t)),
] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());

interface Novedad { archivos: Record<string, Fila[] | 'roto' | Error>; texto?: string; error?: Error }
const HOME = Symbol('home');
// WebCampus de mentira: las novedades, en el orden en que las lista el home, con sus adjuntos.
async function campus(novedades: Novedad[]) {
  const paginas = new Map<string | symbol, string | Error>([[HOME, novedades.map((_, i) => `<a href="Novedades.aspx?Id=${i + 1}&EsDC=False">n</a>`).join('')]]);
  const bytes = new Map<string, Uint8Array | Error>();
  for (const [i, n] of novedades.entries()) {
    const links: string[] = [];
    for (const [nombre, contenido] of Object.entries(n.archivos)) {
      const path = `/DocsDownload/Novedades/${nombre}`;
      links.push(`<a href="${path}">Previos</a>`);
      bytes.set(path, contenido === 'roto' ? new Uint8Array([1, 2, 3]) : contenido instanceof Error ? contenido : await excel(contenido));
    }
    paginas.set(String(i + 1), n.error ?? `<div id="ctl00_ContentPlaceHolderMain_Pnl_Novedad"><h3>Exámenes Previos</h3><p>${n.texto ?? ''}</p>${links.join('')}</div>`);
  }
  const dar = <T>(v: T | Error | undefined): T => { if (v instanceof Error || v === undefined) throw v ?? new Error('404'); return v; };
  const wc = new WebCampus({ get: async (p: string) => p.endsWith('.xlsx')
    ? { html: '', bytes: dar(bytes.get(p)) }
    : { html: dar(paginas.get(/[?&]Id=(\d+)/.exec(p)?.[1] ?? HOME)) } } as never);
  wc.historial = async () => ({ materias: ['9.9.001', '9.9.002'].map((codigo) => ({ codigo, nombre: `MATERIA ${codigo}`, situacion: 'final_pendiente' })) }) as never;
  wc.correlativas = async () => ({ plan: '1', materias: [{ codigo: '9.9.001', nombre: 'MATERIA 9.9.001', anio: null, cuatrimestre: null, anteriores: [] }] }) as never;
  return wc;
}

type Salida = { content: { text: string }[]; isError?: boolean };
async function llamar(novedades: Novedad[], tool = 'webcampus_exam_schedule', args: object = {}): Promise<Salida> {
  const tools = new Map<string, (a: object) => Promise<Salida>>();
  const server = { registerTool: (n: string, _c: unknown, h: never) => { tools.set(n, h); }, server: {} } as unknown as McpServer;
  const wc = await campus(novedades);
  registerWebCampusTools(server, new Set(['webcampus.leer']) as never, wc);
  registerPiaTools(server, new Set(['pia.leer']) as never, wc, { ventanas: async () => [{ tipo: 'examenes', nombre: 'Previos', abierta: true, desde: null, hasta: null }] } as never, {} as never);
  return tools.get(tool)!(args);
}
async function cronograma(novedades: Novedad[]) {
  const r = JSON.parse((await llamar(novedades)).content[0]!.text);
  return { ...r, mesas: (r.examenes as Record<string, string>[]).map((e) => `${e.codigo} ${e.fecha} ${e.cronograma}`) };
}

const NOVDIC: Fila[] = [['9.9.001', '03/12/2026', '20001'], ['9.9.002', '04/12/2026', '20002']];
const FEBMAR: Fila[] = [['9.9.001', '02/03/2027', '20001'], ['9.9.002', '03/03/2027', '20002']];

describe('varios cronogramas de previos publicados', () => {
  it.each([['noviembre-diciembre', false], ['febrero-marzo', true]])('salen las mesas de los dos, con su cronograma, aunque primero esté el de %s', async (_n, alReves) => {
    const ns: Novedad[] = [{ archivos: { '1_1_novdic26.xlsx': NOVDIC } }, { archivos: { '2_1_febmar27.xlsx': FEBMAR } }];
    const r = await cronograma(alReves ? ns.reverse() : ns);
    expect(r.mesas).toEqual([
      '9.9.001 03/12/2026 1_1_novdic26.xlsx', '9.9.002 04/12/2026 1_1_novdic26.xlsx',
      '9.9.001 02/03/2027 2_1_febmar27.xlsx', '9.9.002 03/03/2027 2_1_febmar27.xlsx',
    ]);
    expect(r.cronogramas).toEqual([
      { archivo: '1_1_novdic26.xlsx', desde: '03/12/2026', hasta: '04/12/2026' },
      { archivo: '2_1_febmar27.xlsx', desde: '02/03/2027', hasta: '03/03/2027' },
    ]);
    expect(r.avisosDeCronogramas).toBeUndefined();
  });

  it('dos Excel en la misma novedad se leen los dos', async () => {
    const r = await cronograma([{ archivos: { '1_1_novdic26.xlsx': NOVDIC, '1_2_febmar27.xlsx': FEBMAR } }]);
    expect(r.mesas).toHaveLength(4);
  });

  it('el mismo llamado repartido por sede no es una versión corregida: salen todas las mesas', async () => {
    const r = await cronograma([
      { archivos: { '1_1_uno.xlsx': [['9.9.001', '02/03/2027', '20001']] }, texto: 'Actualizado al 10 de diciembre' },
      { archivos: { '2_1_dos.xlsx': [['9.9.001', '02/03/2027', '20009', 'SEDE DOS']] }, texto: 'Actualizado al 18 de diciembre' },
    ]);
    expect(r.mesas).toHaveLength(2);
    expect(r.avisosDeCronogramas).toBeUndefined();
  });
});

describe('versión corregida del mismo cronograma', () => {
  const corregido: Fila[] = [['9.9.001', '05/03/2027', '20001'], ['9.9.002', '03/03/2027', '20002']];
  // "Actualizado al…" viene sin año: enero es posterior a diciembre.
  it.each([
    ['10 de diciembre', '18 de diciembre', '18/12/2026'],
    ['18 de diciembre', '8 de enero', '08/01/2027'],
    ['18 de diciembre de 2026', '8 de enero de 2027', '08/01/2027'],
  ])('gana la más nueva según lo publicado (%s, %s), en cualquier orden y sin duplicar', async (vieja, nueva, actualizadoAl) => {
    const ns = (): Novedad[] => [
      { archivos: { '1_1_febmar27.xlsx': FEBMAR }, texto: `Actualizado al ${vieja}` },
      { archivos: { '2_1_febmar27.xlsx': corregido }, texto: `Actualizado al ${nueva}` },
    ];
    for (const r of [await cronograma(ns()), await cronograma(ns().reverse())]) {
      expect(r.mesas).toEqual(['9.9.001 05/03/2027 2_1_febmar27.xlsx', '9.9.002 03/03/2027 2_1_febmar27.xlsx']);
      expect(r.cronogramas).toEqual([{ archivo: '2_1_febmar27.xlsx', desde: '03/03/2027', hasta: '05/03/2027', actualizadoAl }]);
      expect(r.avisosDeCronogramas).toBeUndefined();
    }
  });

  it.each([['sin fecha de actualización', ''], ['con la misma fecha', 'Actualizado al 18 de diciembre']])('%s no elige: avisa, muestra lo que cambia de las dos y no repite lo igual', async (_n, texto) => {
    const r = await cronograma([{ archivos: { '1_1_febmar27.xlsx': FEBMAR }, texto }, { archivos: { '2_1_febmar27.xlsx': corregido }, texto }]);
    expect(r.mesas.filter((m: string) => m.startsWith('9.9.001'))).toEqual(['9.9.001 02/03/2027 1_1_febmar27.xlsx', '9.9.001 05/03/2027 2_1_febmar27.xlsx']);
    expect(r.mesas.filter((m: string) => m.startsWith('9.9.002'))).toHaveLength(1);
    expect(r.avisosDeCronogramas[0]).toContain('1_1_febmar27.xlsx y 2_1_febmar27.xlsx');
    expect(r.avisosDeCronogramas[0]).toContain('no dice cuál es más nueva');
  });
});

describe('cuando algo no se puede leer', () => {
  it.each([['roto', 'roto' as const], ['que no baja', new Error('UADE no respondió')]])('un Excel %s: salen las mesas del otro, avisa cuál falló y se reintenta pronto', async (_n, malo) => {
    const r = await cronograma([{ archivos: { '1_1_novdic26.xlsx': malo } }, { archivos: { '2_1_febmar27.xlsx': FEBMAR } }]);
    expect(r.mesas).toHaveLength(2);
    expect(r.avisosDeCronogramas).toEqual([expect.stringContaining('1_1_novdic26.xlsx')]);
    expect(guardado.ttl).toBe(1);
  });

  it('una novedad que no abre no tapa el cronograma de otra, y se avisa', async () => {
    const r = await cronograma([{ archivos: { '1_1_febmar27.xlsx': FEBMAR } }, { archivos: {}, error: new Error('UADE no respondió') }]);
    expect(r.mesas).toHaveLength(2);
    expect(r.avisosDeCronogramas).toHaveLength(1);
  });

  it('si no se pudo leer ninguno, o venció la sesión, es un error', async () => {
    const roto = await llamar([{ archivos: { '1_1_novdic26.xlsx': 'roto' } }]);
    expect(roto).toMatchObject({ isError: true });
    expect(roto.content[0]!.text).toContain('no es válido');
    expect(await llamar([{ archivos: { '1_1_novdic26.xlsx': NOVDIC, '1_2_febmar27.xlsx': new SessionExpiredError('Sesión vencida') } }])).toMatchObject({ isError: true });
    expect((await llamar([])).content[0]!.text).toContain('No encontré una novedad');
  });

  it('pia_prepare_enrollment también avisa', async () => {
    const r = await llamar([{ archivos: { '1_1_novdic26.xlsx': 'roto' } }, { archivos: { '2_1_febmar27.xlsx': FEBMAR } }], 'pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' });
    expect(r.content[0]!.text).toContain('02/03/2027');
    expect(r.content[0]!.text).toContain('1_1_novdic26.xlsx');
  });
});

describe('una mesa con una fecha que no se entiende (#148)', () => {
  const SIN_FECHA: Novedad[] = [{ archivos: { '1_1_febmar27.xlsx': [['9.9.001', 'A confirmar', '20001'], ['9.9.002', '03/03/2027', '20002']] } }];

  it('webcampus_exam_schedule muestra el texto de UADE y avisa que no se pudo leer como fecha', async () => {
    const r = await cronograma(SIN_FECHA);
    expect(r.examenes.map((e: Record<string, unknown>) => [e.codigo, e.fecha, e.fechaTexto])).toEqual([['9.9.001', undefined, 'A confirmar'], ['9.9.002', '03/03/2027', undefined]]);
    expect(r.avisoDeFechas).toMatch(/no se pudo leer como fecha.*fechaTexto/);
    expect(r.cronogramas[0]).toMatchObject({ desde: '03/03/2027', hasta: '03/03/2027' }); // el texto no cuenta como fecha
  });

  it('sin fechas raras no hay aviso', async () => {
    expect((await cronograma([{ archivos: { '1_1_febmar27.xlsx': FEBMAR } }])).avisoDeFechas).toBeUndefined();
  });

  it('el resumen de inscripción a examen también lo dice, en vez de "sin fecha"', async () => {
    const r = (await llamar(SIN_FECHA, 'pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' })).content[0]!.text;
    expect(r).toContain('Fechas en el cronograma: SEDE UNO · "A confirmar" (así lo publicó UADE: no se pudo leer como fecha) 12:30');
  });
});
