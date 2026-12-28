// #143: webcampus_schedule_planner con una materia que no se dicta combina las demás y la nombra.
// Solo se tolera eso: una sesión vencida o una página que no se pudo leer siguen cortando la respuesta.
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.UADE_MCP_CACHE = '0'; process.env.UADE_MCP_AVISO_VERSION = '0'; });

import { ErrorDeUso } from '../src/error-de-uso.js';
import { SessionExpiredError } from '../src/net/session.js';
import type { ClaseOfertada } from '../src/sources/webcampus/parse.js';
import { registerInscripcionesTools } from '../src/tools/inscripciones.js';

type R = { content: { text: string }[]; isError?: boolean };
const clase = (codigo: string, n: string, over: Partial<ClaseOfertada> = {}): ClaseOfertada => ({
  codigo, materia: `MATERIA ${codigo}`, sede: 'MONSERRAT', clase: n, regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE',
  anio: '', dias: ['L'], horario: '18:30 - 22:30', desde: '2099-03-15', hasta: '2099-07-05', regimenAprobacion: null, ...over,
});
const noFigura = (codigo: string) => new ErrorDeUso(`La materia ${codigo} no está en la programación de tu carrera para este cuatrimestre.`);

// oferta: las clases de cada código, o el error que da leerlas.
async function planificador(oferta: Record<string, ClaseOfertada[] | Error>, args: Record<string, unknown> = {}): Promise<R> {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const wc = { oferta: async (_l: string, c: string) => { const o = oferta[c]!; if (o instanceof Error) throw o; return o; } };
  registerInscripcionesTools({ registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } } as never, new Set(['pia.leer']) as never, wc as never, { linkProgramacion: async () => '/x' } as never);
  return tools.webcampus_schedule_planner!({ subjects: Object.keys(oferta), ...args });
}
const datos = (r: R) => { expect(r.isError, r.content[0]!.text).toBeFalsy(); return JSON.parse(r.content[0]!.text); };

describe('webcampus_schedule_planner con una materia que no se dicta (#143)', () => {
  it('una de dos: combina la que se dicta y nombra la que falta', async () => {
    const d = datos(await planificador({ '9.9.001': [clase('9.9.001', '11')], '9.9.002': noFigura('9.9.002') }));
    expect(d.combinaciones).toHaveLength(1);
    expect(d.combinaciones[0].clases.map((c: ClaseOfertada) => c.clase)).toEqual(['11']);
    expect(d.sinClases).toEqual([expect.stringMatching(/9\.9\.002.*no está en la programación/)]);
  });

  it('ninguna se dicta: lo dice de cada una y no trae combinaciones', async () => {
    const d = datos(await planificador({ '9.9.001': noFigura('9.9.001'), '9.9.002': noFigura('9.9.002') }));
    expect(d.combinaciones).toBeUndefined();
    expect(d.sinClases).toEqual([expect.stringMatching(/9\.9\.001.*no está en la programación/), expect.stringMatching(/9\.9\.002.*no está en la programación/)]);
  });

  it.each([
    ['sesión vencida', new SessionExpiredError('webcampus')],
    ['corte de red', new TypeError('fetch failed')],
  ])('%s mientras se leen las clases: es un error, no "no se dicta"', async (_n, error) => {
    const r = await planificador({ '9.9.001': [clase('9.9.001', '11')], '9.9.002': error });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toBe(error.message);
  });

  it('distingue la que no se dicta de la que se dicta pero no con esos filtros', async () => {
    const d = datos(await planificador({ '9.9.001': [clase('9.9.001', '11')], '9.9.002': noFigura('9.9.002'), '9.9.003': [clase('9.9.003', '31', { turno: 'MAÑANA', sede: 'BELGRANO', horario: '08:00 - 12:00' })] }, { shifts: ['NOCHE'] }));
    expect(d.combinaciones).toHaveLength(1);
    expect(d.sinClases).toHaveLength(2);
    expect(d.sinClases[0]).toMatch(/9\.9\.002.*no está en la programación/);
    expect(d.sinClases[1]).toMatch(/9\.9\.003.*se dicta, pero.*BELGRANO \(mañana\)/);
  });
});
