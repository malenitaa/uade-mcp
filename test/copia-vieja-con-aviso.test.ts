// #268: si WebCampus falla y se usa una copia guardada, la respuesta lo dice con la fecha y el motivo,
// también cuando no trae la fecha de esa copia ("no está en tu plan").
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

let falla: ((u: URL) => Response) | null; // lo que contesta WebCampus a todo; null: las fixtures
let s: Simulada;
beforeEach(async () => {
  // Antes de levantar el servidor: la copia local toma el reloj al crearse.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-10-01T10:00:00Z') });
  falla = null;
  s = await levantar((u) => (u.origin === WC ? falla?.(u) : undefined));
});
afterEach(async () => { vi.useRealTimers(); await s.cerrar(); vi.resetModules(); });

const programa = () => s.llamar('webcampus_course_program', { subject: 'MATERIA QUE NO EXISTE' });
const avisos = (textos: string[]) => textos.slice(1).filter((t) => t.includes('copia guardada'));

it.each<[string, () => Response, string]>([
  ['responde 503', () => new Response('x', { status: 503 }), 'UADE no respondió'],
  ['no hay red', () => { throw new TypeError('fetch failed', { cause: new Error('ENOTFOUND') }); }, 'UADE no respondió'],
  ['la sesión venció', () => new Response('x', { status: 401 }), 'sesión vencida'],
])('si %s, "no está en tu plan" dice de cuándo es la copia que miró y por qué', async (_, contestar, motivo) => {
  expect((await programa()).textos).toHaveLength(1); // recién leído: sin aviso
  falla = contestar;
  vi.setSystemTime(new Date('2030-10-05T10:00:00Z'));
  const { texto, textos } = await programa();
  expect(texto).toContain('no está en tu plan');
  expect(avisos(textos)).toHaveLength(1);
  expect(avisos(textos)[0]).toContain('01/10/2030 07:00');
  expect(avisos(textos)[0]).toContain(motivo);
});

it('varias copias por el mismo motivo van en un solo aviso, con la fecha de la más vieja', async () => {
  const apuntes = () => s.llamar('webcampus_course_materials', { idAula: '999999' });
  await s.llamar('webcampus_current_courses');
  vi.setSystemTime(new Date('2030-10-01T12:00:00Z'));
  await apuntes();
  falla = () => new Response('x', { status: 503 });
  vi.setSystemTime(new Date('2030-10-05T10:00:00Z'));
  const { texto, textos } = await apuntes();
  expect(texto).toContain('No encontré el aula');
  expect(avisos(textos)).toHaveLength(1);
  expect(avisos(textos)[0]).toContain('01/10/2030 07:00');
});

it('si la respuesta ya dice la fecha y el motivo de esa copia, no se repite', async () => {
  await s.llamar('webcampus_transcript');
  falla = () => new Response('x', { status: 503 });
  vi.setSystemTime(new Date('2030-10-05T10:00:00Z'));
  const { data, textos } = await s.llamar('webcampus_transcript');
  expect(data.actualizado).toBe('01/10/2030 07:00 (copia guardada, no se pudo actualizar: UADE no respondió)');
  expect(textos).toHaveLength(1);
});
