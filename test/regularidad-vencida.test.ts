// #123: un final con la regularidad vencida no se ofrece como rendible. Va a una lista aparte, con
// la fecha y la indicación de consultar (UADE puede dar prórrogas: no se afirma que no puede).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Carpeta de datos temporal, copia local apagada y llavero de mentira: nada real se toca.
vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-regularidad-'));
  process.env.UADE_MCP_CACHE = '0';
  process.env.UADE_MCP_AVISO_VERSION = '0';
});
vi.mock('@napi-rs/keyring', () => ({ Entry: class { getPassword() { return null; } setPassword() {} deletePassword() { return true; } } }));

import { registerElegibilidadTools, registerPlanCuatrimestreTools } from '../src/tools/inscripciones.js';
import { registerPiaTools } from '../src/tools/pia.js';

type R = { content: { type: string; text: string }[]; isError?: boolean };
type Registrar = (server: never, permisos: never, wc: never, insc: never) => void;
const PERMISOS = new Set(['webcampus.leer', 'pia.leer']) as never;
const VENCIDO = 'rendirConRegularidadVencida', VENCIDO_PLAN = 'finalesConRegularidadVencida';

// Una sola materia en el plan, sin correlativas, que figura como final pendiente con estas fechas.
function fuentes(fechas: { fechaRegularizacion?: string; vencimientoRegularidad?: string }) {
  const materia = { codigo: '9.9.001', nombre: 'MATERIA FICTICIA', horas: 68, anio: 'PRIMER AÑO', situacion: 'final_pendiente', situacionTexto: '', nota: null, notaTexto: null, fechaAprobacion: null, fechaRegularizacion: null, vencimientoRegularidad: null, intentos: [], ...fechas };
  const wc = {
    historial: async () => ({ carrera: 'LIC. DE PRUEBA', plan: '1', promedio: null, materias: [materia] }),
    correlativas: async () => ({ plan: '1', materias: [{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA', anio: '1° Año', cuatrimestre: null, anteriores: [] }] }),
    ofertaMaterias: async () => [],
    examenesPrevios: async () => ({ archivo: 'previos.xlsx', filtro: '', examenes: [{ sede: 'SEDE FICTICIA', codigo: '9.9.001', materia: 'MATERIA FICTICIA', fecha: '2027-03-20', hora: '18:30', aula: null, clase: null, docentes: [] }] }),
  };
  const insc = {
    linkProgramacion: async () => '/x',
    ventanas: async () => [{ sede: null, nombre: 'Exámenes previos', tipo: 'examenes', abierta: true, desde: '2027-03-01', hasta: '2027-03-31', link: '/y' }],
  };
  return { wc: wc as never, insc: insc as never };
}
async function llamar(registrar: Registrar, tool: string, args: Record<string, unknown>, fechas: Parameters<typeof fuentes>[0]): Promise<R> {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const { wc, insc } = fuentes(fechas);
  registrar({ registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } } as never, PERMISOS, wc, insc);
  return tools[tool]!(args);
}
const elegibles = async (fechas: Parameters<typeof fuentes>[0]) => JSON.parse((await llamar(registerElegibilidadTools, 'uade_eligible_subjects', {}, fechas)).content[0]!.text);
const planProximo = async (fechas: Parameters<typeof fuentes>[0]) => JSON.parse((await llamar(registerPlanCuatrimestreTools as Registrar, 'uade_plan_next_term', {}, fechas)).content[0]!.text);
const resumenExamen = (fechas: Parameters<typeof fuentes>[0]) => llamar(registerPiaTools as Registrar, 'pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' }, fechas);

// Hoy es 10/03/2027 al mediodía de Buenos Aires, salvo que el caso diga otra cosa.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-03-10T12:00:00-03:00')); });
afterEach(() => { vi.useRealTimers(); });

describe('uade_eligible_subjects', () => {
  it('la regularidad venció en 07/2022: no sale en podesRendir, sale aparte con la fecha y la indicación de consultar', async () => {
    const d = await elegibles({ fechaRegularizacion: '2020-07-10', vencimientoRegularidad: '2022-07' });
    expect(d.podesRendir ?? []).toEqual([]);
    expect(d[VENCIDO]).toHaveLength(1);
    expect(d[VENCIDO][0]).toMatchObject({ codigo: '9.9.001', venceRegularidad: '07/2022' });
    expect(d[VENCIDO][0].nota).toMatch(/WebCampus.*venció.*consultá/i);
  });

  it('vence en el mes en curso: sigue en podesRendir (WebCampus publica mes y año: el mes se toma entero)', async () => {
    const d = await elegibles({ fechaRegularizacion: '2025-03-10', vencimientoRegularidad: '2027-03' });
    expect(d.podesRendir.map((m: { codigo: string }) => m.codigo)).toEqual(['9.9.001']);
    expect(d[VENCIDO]).toBeUndefined();
  });

  it('el último día del mes a las 22:00 de Buenos Aires (en UTC ya es el mes siguiente) sigue en podesRendir', async () => {
    vi.setSystemTime(new Date('2027-03-31T22:00:00-03:00'));
    const d = await elegibles({ fechaRegularizacion: '2025-03-10', vencimientoRegularidad: '2027-03' });
    expect(d.podesRendir.map((m: { codigo: string }) => m.codigo)).toEqual(['9.9.001']);
    expect(d[VENCIDO]).toBeUndefined();
  });

  it('venció el mes pasado: ya no sale en podesRendir', async () => {
    const d = await elegibles({ fechaRegularizacion: '2025-02-10', vencimientoRegularidad: '2027-02' });
    expect(d.podesRendir ?? []).toEqual([]);
    expect(d[VENCIDO][0]).toMatchObject({ codigo: '9.9.001', venceRegularidad: '02/2027' });
  });

  it('sin fecha de vencimiento ni de regularización: sigue en podesRendir', async () => {
    const d = await elegibles({});
    expect(d.podesRendir.map((m: { codigo: string }) => m.codigo)).toEqual(['9.9.001']);
    expect(d[VENCIDO]).toBeUndefined();
  });

  it('WebCampus no publica el vencimiento y pasaron más de 2 años de la regularización: sale aparte, y dice que la fecha está calculada', async () => {
    const d = await elegibles({ fechaRegularizacion: '2020-07-10' });
    expect(d.podesRendir ?? []).toEqual([]);
    expect(d[VENCIDO][0]).toMatchObject({ codigo: '9.9.001', venceRegularidad: '10/07/2022' });
    expect(d[VENCIDO][0].nota).toMatch(/no publica.*calculad.*consultá/i);
    expect(d[VENCIDO][0].nota).not.toMatch(/según WebCampus/i);
  });

  it('el vencimiento sale como mm/aaaa, no como aaaa-mm', async () => {
    const d = await elegibles({ fechaRegularizacion: '2026-07-10', vencimientoRegularidad: '2028-07' });
    expect(d.podesRendir[0].venceRegularidad).toBe('07/2028');
  });
});

describe('uade_plan_next_term', () => {
  it('no ofrece el final vencido entre los que podés rendir: lo lista aparte, con cuándo venció', async () => {
    const d = await planProximo({ fechaRegularizacion: '2020-07-10', vencimientoRegularidad: '2022-07' });
    expect(d.finalesQuePodesRendir ?? []).toEqual([]);
    expect(d[VENCIDO_PLAN][0]).toMatchObject({ codigo: '9.9.001', venceRegularidad: '07/2022' });
    expect(d[VENCIDO_PLAN][0].nota).toMatch(/venció.*consultá/i);
  });

  it('a un final vigente le muestra hasta cuándo dura la regularidad', async () => {
    const d = await planProximo({ fechaRegularizacion: '2026-07-10', vencimientoRegularidad: '2028-07' });
    expect(d.finalesQuePodesRendir).toEqual([{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA', venceRegularidad: '07/2028' }]);
    expect(d[VENCIDO_PLAN]).toBeUndefined();
  });
});

describe('pia_prepare_enrollment (examen)', () => {
  it('con la regularidad vencida avisa cuándo venció y que no se pudo confirmar que pueda rendir', async () => {
    const r = await resumenExamen({ fechaRegularizacion: '2020-07-10', vencimientoRegularidad: '2022-07' });
    expect(r.content[0]!.text).toMatch(/regularidad.*venció.*07\/2022/i);
    expect(r.content[0]!.text).toMatch(/no se pudo confirmar/i);
  });

  it('con la regularidad vigente arma el resumen sin ese aviso', async () => {
    const r = await resumenExamen({ fechaRegularizacion: '2026-07-10', vencimientoRegularidad: '2028-07' });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]!.text).toContain('INSCRIPCIÓN A EXAMEN PREVIO');
    expect(r.content[0]!.text).not.toMatch(/venció/i);
  });
});
