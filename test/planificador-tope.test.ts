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

import { planificar, solapan, variadas } from '../src/sources/planificador/index.js';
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

// Ofertas al azar, siempre las mismas: `materias` materias de `clases` clases en las sedes dadas.
const DIAS = ['L', 'M', 'MI', 'J', 'V', 'S'];
function alAzar(semilla: number, materias: number, clases: number, sedes: string[], horarios: string[]): Map<string, ClaseOfertada[]> {
  let s = semilla;
  const de = <T>(xs: T[]): T => { s = (s * 1664525 + 1013904223) % 4294967296; return xs[Math.floor((s / 4294967296) * xs.length)]!; };
  return new Map(Array.from({ length: materias }, (_, m) => [`9.9.00${m}`, Array.from({ length: clases }, (_, i) => clase(`9.9.00${m}`, `${m}-${i}`, de(DIAS), de(horarios), { sede: de(sedes) }))]));
}
const sedesDe = (cs: { sedes: string[] }[]) => new Set(cs.map((c) => c.sedes.join('+')));

describe('la búsqueda de las mejores semanas (#160)', () => {
  afterEach(() => { tope.valor = undefined; });

  it('con 6 materias de 16 clases encuentra la semana de un solo día', () => {
    // 15 clases repartidas de martes a sábado y, última en la lista, una el lunes en un bloque propio.
    const oferta = new Map(Array.from({ length: 6 }, (_, m) => {
      const hora = (h: number) => `${String(h).padStart(2, '0')}:00`;
      return [`9.9.00${m}`, [
        ...Array.from({ length: 15 }, (_, i) => clase(`9.9.00${m}`, String(i), DIAS[1 + (i % 5)]!, ['08:00 - 10:00', '10:00 - 12:00', '14:00 - 16:00'][Math.floor(i / 5)]!)),
        clase(`9.9.00${m}`, '99', 'L', `${hora(8 + 2 * m)} - ${hora(10 + 2 * m)}`),
      ]];
    }));
    const r = planificar(oferta, {}, 1);
    expect(r.truncado).toBe(false);
    expect(r.combinaciones[0]).toMatchObject({ diasDeCursada: ['L'], horasHueco: 0 });
  });

  it('da los mismos puntajes que probar todas las combinaciones', () => {
    for (let semilla = 1; semilla <= 15; semilla++) {
      const oferta = alAzar(semilla, 4, 6, ['A', 'B', 'C'], ['08:00 - 10:15', '10:30 - 12:00', '14:00 - 18:00', '18:30 - 22:30']);
      const todas = [...oferta.values()].reduce<ClaseOfertada[][]>((ys, cs) => ys.flatMap((y) => cs.filter((c) => !y.some((x) => solapan(x, c))).map((c) => [...y, c])), [[]]);
      // El puntaje de una semana armada a mano es el que da el planificador si no tiene otra para elegir.
      const puntajes = todas.map((cs) => planificar(new Map(cs.map((c) => [c.codigo, [c]]))).combinaciones[0]!.puntaje).sort((a, b) => a - b);
      expect(planificar(oferta, {}, 10).combinaciones.map((c) => c.puntaje), `semilla ${semilla}`).toEqual(puntajes.slice(0, 10));
    }
  });

  it('las opciones siguen incluyendo sedes distintas, aunque una sola tenga las mejores semanas', () => {
    // En A hay de sobra para llenar las opciones con semanas de un día; en B, una sola clase por materia y en días distintos.
    const oferta = new Map(['9.9.001', '9.9.002'].map((c, m) => [c, [
      ...DIAS.slice(0, 5).map((d, i) => clase(c, `A${i}`, d, m ? '10:00 - 12:00' : '08:00 - 10:00', { sede: 'A' })),
      clase(c, 'B', m ? 'L' : 'S', '18:30 - 22:30', { sede: 'B' }),
    ]]));
    const r = planificar(oferta, {}, Number.MAX_SAFE_INTEGER);
    expect(r.combinaciones.slice(0, 5).every((c) => c.sedes.join() === 'A')).toBe(true); // las cinco mejores, todas en A
    expect(sedesDe(variadas(r.combinaciones, 5))).toEqual(new Set(['A', 'A+B', 'B']));
  });

  it('si la búsqueda se corta, tampoco se pierde la variedad de sedes', () => {
    const oferta = alAzar(7, 6, 18, ['A', 'B', 'C'], ['08:00 - 09:00', '09:15 - 10:15', '10:30 - 11:30', '14:00 - 15:00', '15:15 - 16:15', '18:30 - 19:30']);
    tope.valor = 2_000;
    const r = planificar(oferta, {}, Number.MAX_SAFE_INTEGER);
    expect(r.truncado).toBe(true);
    expect(sedesDe(variadas(r.combinaciones, 5)).size).toBe(5);
  });

  it('una oferta grande que no entra: se sabe que es imposible, no que faltó mirar', () => {
    // Seis materias con 18 clases cada una y solo cinco noches para repartir.
    const oferta = new Map(Array.from({ length: 6 }, (_, m) => [`9.9.00${m}`, Array.from({ length: 18 }, (_, i) => clase(`9.9.00${m}`, `${m}-${i}`, DIAS[i % 5]!, '18:30 - 22:30', { sede: 'ABC'[i % 3]! }))]));
    const r = planificar(oferta);
    expect(r.truncado).toBe(false);
    expect(r.conflictos[0]).toMatch(/^No hay ninguna semana posible con las 6 materias juntas/);
  });
});
