// #166: materias que entran de a dos pero no todas juntas. Las dos tools dicen que no hay semana
// posible y con qué se destraba. Datos sintéticos.
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.UADE_MCP_CACHE = '0'; process.env.UADE_MCP_AVISO_VERSION = '0'; });

import type { ClaseOfertada } from '../src/sources/webcampus/parse.js';
import { registerInscripcionesTools, registerPlanCuatrimestreTools } from '../src/tools/inscripciones.js';

const clase = (codigo: string, n: string, dia: string, over: Partial<ClaseOfertada> = {}): ClaseOfertada => ({
  codigo, materia: `MATERIA ${codigo}`, sede: 'SEDE FICTICIA', clase: n, regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE',
  anio: '', dias: [dia], horario: '18:30 - 22:30', desde: '2099-03-01', hasta: '2099-07-01', regimenAprobacion: null, ...over,
});
// Una clase por día pedido, siempre a la noche.
const noches = (codigo: string, ...dias: string[]) => dias.map((d, i) => clase(codigo, `${codigo.slice(-1)}${i}`, d));

async function llamar(tool: string, clases: ClaseOfertada[][], args: Record<string, unknown> = {}) {
  const oferta = new Map(clases.map((cs) => [cs[0]!.codigo.replace(/^[A-Z]/, ''), cs]));
  const materias = [...oferta.keys()].map((codigo) => ({ codigo, nombre: `MATERIA ${codigo}`, anio: null, cuatrimestre: null, anteriores: [] }));
  const wc = {
    historial: async () => ({ carrera: 'LIC. DE PRUEBA', plan: '1', promedio: null, materias: [] }),
    correlativas: async () => ({ plan: '1', materias }),
    ofertaMaterias: async () => materias,
    oferta: async (_l: string, c: string) => oferta.get(c)!,
  } as never;
  const insc = { linkProgramacion: async () => '/x' } as never;
  const tools: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } } as never;
  const permisos = new Set(['webcampus.leer', 'pia.leer']) as never;
  registerInscripcionesTools(server, permisos, wc, insc);
  registerPlanCuatrimestreTools(server, permisos, wc, insc);
  const r = await tools[tool]!({ subjects: [...oferta.keys()], ...args });
  expect(r.isError, r.content[0]!.text).toBeFalsy();
  return JSON.parse(r.content[0]!.text);
}

describe.each(['uade_plan_next_term', 'webcampus_schedule_planner'])('%s sin semana posible (#166)', (tool) => {
  it('tres que entran de a dos: dice que no hay semana y cuál sacar', async () => {
    const d = await llamar(tool, [noches('9.9.001', 'L', 'M'), noches('9.9.002', 'L', 'M'), noches('9.9.003', 'L', 'M')]);
    expect(d.combinaciones).toBeUndefined();
    expect(d.conflictos).toEqual(['No hay ninguna semana posible con las 3 materias juntas, aunque de a dos entran. Entran las demás si sacás una de estas: MATERIA 9.9.001 (9.9.001), MATERIA 9.9.002 (9.9.002), MATERIA 9.9.003 (9.9.003).']);
  });

  it('nombra solo las que destraban', async () => {
    // Las tres primeras se pelean por lunes y martes; la cuarta va los miércoles: sacarla no sirve.
    const d = await llamar(tool, [noches('9.9.001', 'L', 'M'), noches('9.9.002', 'L', 'M'), noches('9.9.003', 'L', 'M'), noches('9.9.004', 'MI')]);
    expect(d.conflictos).toHaveLength(1);
    expect(d.conflictos[0]).toContain('9.9.001');
    expect(d.conflictos[0]).not.toContain('9.9.004');
  });

  it('si no alcanza con sacar una, lo dice', async () => {
    const d = await llamar(tool, ['1', '2', '3', '4'].map((n) => noches(`9.9.00${n}`, 'L', 'M')));
    expect(d.conflictos).toEqual(['No hay ninguna semana posible con las 4 materias juntas, aunque de a dos entran. No alcanza con sacar una sola.']);
  });

  it('si son los filtros los que no dejan, lo dice', async () => {
    const con = (codigo: string) => [...noches(codigo, 'L', 'M'), clase(codigo, '9', 'MI', { turno: 'MAÑANA', horario: '08:00 - 12:00' })];
    const d = await llamar(tool, [con('9.9.001'), con('9.9.002'), con('9.9.003')], { shifts: ['NOCHE'] });
    expect(d.conflictos).toHaveLength(1);
    expect(d.conflictos[0]).toMatch(/Sin los filtros que pediste entran todas\.$/);
  });

  it('una materia que WebCampus publica con letra adelante del código también se explica', async () => {
    const conLetra = (codigo: string) => noches(codigo, 'L', 'M').map((c) => ({ ...c, codigo: `A${c.codigo}` }));
    const clases = [conLetra('9.9.001'), noches('9.9.002', 'L', 'M'), noches('9.9.003', 'L', 'M')];
    expect((await llamar(tool, clases)).conflictos[0]).toContain('MATERIA 9.9.001 (A9.9.001)');
  });

  it('dos que chocan siempre: el mensaje de antes, y nada más', async () => {
    const d = await llamar(tool, [noches('9.9.001', 'L'), noches('9.9.002', 'L'), noches('9.9.003', 'M')]);
    expect(d.conflictos).toEqual(['MATERIA 9.9.001 (9.9.001) y MATERIA 9.9.002 (9.9.002) chocan en todas sus clases']);
  });

  it('con semana posible no hay aviso', async () => {
    const d = await llamar(tool, [noches('9.9.001', 'L', 'M'), noches('9.9.002', 'L', 'M')]);
    expect(d.combinaciones.length).toBeGreaterThan(0);
    expect(d.conflictos).toBeUndefined();
  });
});
