// #92: `actualizado` sale en dd/mm/aaaa y hora de Buenos Aires, no en UTC. Adentro sigue en UTC, que es como
// se comparan dos lecturas.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

let s: Simulada;
let caida = false;
const ahora = (iso: string) => vi.setSystemTime(new Date(iso));
beforeEach(async () => {
  caida = false;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T22:30:00-03:00') });
  s = await levantar((u) => (caida && u.origin === WC ? new Response('x', { status: 503 }) : undefined));
});
afterEach(async () => { await s.cerrar(); vi.useRealTimers(); vi.resetModules(); });

it('lo leído a las 22:30 no dice el día siguiente', async () => {
  expect((await s.llamar('webcampus_terms')).data.actualizado).toBe('23/12/2026 22:30');
});

it('con una copia que no se pudo actualizar, la hora también es la de acá y queda el motivo', async () => {
  await s.llamar('webcampus_terms');
  caida = true;
  ahora('2026-12-26T10:00:00-03:00');
  expect((await s.llamar('webcampus_terms')).data.actualizado).toBe('23/12/2026 22:30 (copia guardada, no se pudo actualizar: UADE no respondió)');
});

it('el planificador informa la lectura más vieja, también si cambió el año', async () => {
  const { cache } = await import('../src/cache/cache.js');
  const clase = (codigo: string, dia: string) => [{ codigo, materia: `MATERIA ${codigo}`, sede: 'SEDE FICTICIA', clase: codigo, turno: 'NOCHE', dias: [dia], horario: '18:30 - 22:30', desde: '2027-03-15', hasta: '2027-07-02' }];
  const guardar = (codigo: string, dia: string) => cache.get(`oferta:${codigo}`, 1e12, async () => clase(codigo, dia));
  await guardar('9.9.001', 'L');
  ahora('2027-01-02T09:00:00-03:00');
  await guardar('9.9.002', 'M');
  ahora('2027-01-02T10:00:00-03:00');
  for (const subjects of [['9.9.001', '9.9.002'], ['9.9.002', '9.9.001']]) {
    const r = await s.llamar('webcampus_schedule_planner', { subjects });
    expect(r.data.combinaciones).toHaveLength(1);
    expect(r.data.actualizado).toBe('23/12/2026 22:30');
  }
});

it('un texto de otro campo que parece una hora sale tal cual, y uno imposible no hace fallar la respuesta', async () => {
  const { run } = await import('../src/tools/common.js');
  const novedades = [{ texto: '2026-12-24T01:30:00Z' }, { texto: '2026-13-01T10:00:00Z (ejemplo de fecha inválida)' }];
  const r = await run(new Set(['webcampus.leer']) as never, 'webcampus.leer', async () => ({ actualizado: '2026-12-24T01:30:00.000Z', novedades }));
  expect(r.isError).toBeFalsy();
  expect(JSON.parse((r.content[0] as { text: string }).text)).toEqual({ actualizado: '23/12/2026 22:30', novedades });
});
