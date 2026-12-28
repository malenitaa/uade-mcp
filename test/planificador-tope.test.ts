// #160: qué pasa cuando hay demasiadas combinaciones para probarlas todas. Datos sintéticos.
import { afterEach, describe, expect, it, vi } from 'vitest';

const { tope } = vi.hoisted(() => {
  process.env.UADE_MCP_CACHE = '0';
  process.env.UADE_MCP_AVISO_VERSION = '0';
  return { tope: { valor: undefined as number | undefined } };
});
// Las tools llaman al planificador de verdad; acá solo se le baja el tope, por su parámetro.
vi.mock('../src/sources/planificador/index.js', async (original) => {
  const real = await original<typeof import('../src/sources/planificador/index.js')>();
  return { ...real, planificar: (o: never, f: never, m: never) => real.planificar(o, f, m, tope.valor) };
});

import type { ClaseOfertada } from '../src/sources/webcampus/parse.js';
import { registerInscripcionesTools, registerPlanCuatrimestreTools } from '../src/tools/inscripciones.js';

const clase = (codigo: string, n: string, dia: string, horario: string, over: Partial<ClaseOfertada> = {}): ClaseOfertada => ({
  codigo, materia: `MATERIA ${codigo}`, sede: 'SEDE FICTICIA', clase: n, regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE',
  anio: '', dias: [dia], horario, desde: '2099-03-01', hasta: '2099-07-01', regimenAprobacion: null, ...over,
});

async function llamar(tool: string, oferta: Map<string, ClaseOfertada[]>) {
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
  const r = await tools[tool]!({ subjects: [...oferta.keys()] });
  expect(r.isError, r.content[0]!.text).toBeFalsy();
  return JSON.parse(r.content[0]!.text);
}

describe.each(['uade_plan_next_term', 'webcampus_schedule_planner'])('%s: aviso del tope (#160)', (tool) => {
  const oferta = new Map(['9.9.001', '9.9.002'].map((c, m) => [c, ['L', 'M', 'MI', 'J'].map((d, i) => clase(c, `${m}${i}`, d, '18:30 - 22:30'))]));
  afterEach(() => { tope.valor = undefined; });

  it('si la búsqueda se cortó, lo dice', async () => {
    tope.valor = 8;
    const d = await llamar(tool, oferta);
    expect(d.combinaciones.length).toBeGreaterThan(0);
    expect([d.aviso, ...(d.avisos ?? [])].join()).toMatch(/demasiadas combinaciones/);
  });

  it('si no se cortó, no aparece ningún aviso', async () => {
    const d = await llamar(tool, oferta);
    expect(d.combinaciones.length).toBeGreaterThan(0);
    expect([d.aviso, d.avisos]).toEqual([undefined, undefined]);
  });
});
