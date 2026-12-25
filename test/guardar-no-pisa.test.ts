// #126: lo que guardan uade_enrollment_schedule y uade_plan_next_term (file=true) en Downloads/uade-mcp
// nunca reemplaza un archivo que ya estaba. Todo sintético, en una carpeta personal temporal.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Carpeta personal y de datos temporales, copia local apagada y llavero de mentira: nada real se toca.
const casa = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uade-guardar-')));
  process.env.HOME = process.env.USERPROFILE = casa;
  process.env.UADE_MCP_HOME = path.join(casa, '.uade-mcp');
  process.env.UADE_MCP_CACHE = '0';
  return casa;
});
vi.mock('@napi-rs/keyring', () => ({ Entry: class { getPassword() { return null; } setPassword() {} deletePassword() { return true; } } }));

import { registerInscripcionesTools, registerPlanCuatrimestreTools } from '../src/tools/inscripciones.js';

type R = { content: { type: string; text?: string }[]; isError?: boolean };
type Tool = (a: Record<string, unknown>) => Promise<R>;
const DIR = join(casa, 'Downloads', 'uade-mcp');
const datos = (r: R) => JSON.parse(r.content[0]!.text!);
function registrar(fn: (server: never) => void): Record<string, Tool> {
  const tools: Record<string, Tool> = {};
  fn({ registerTool: (n: string, _c: unknown, cb: Tool) => { tools[n] = cb; } } as never);
  return tools;
}

beforeEach(() => {
  expect(homedir()).toBe(casa); // nunca la carpeta real
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-03-10T12:00:30-03:00'));
});
afterEach(() => { vi.useRealTimers(); });

it('guardar el cronograma no toca el que ya estaba: el nuevo va con " (2)" y la respuesta da su ruta', async () => {
  mkdirSync(DIR, { recursive: true });
  const previo = join(DIR, 'cronograma-inscripcion.png');
  writeFileSync(previo, 'el del cuatrimestre pasado, con mis anotaciones');
  const imagen = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const insc = { cronograma: async () => ({ url: 'https://inscripciones.uade.edu.ar/Content/images/cuadro.png', alt: 'Cronograma ficticio', mimeType: 'image/png', bytes: imagen }) };
  const tools = registrar((s) => registerInscripcionesTools(s, new Set(['pia.leer']) as never, {} as never, insc as never));

  const r = await tools['uade_enrollment_schedule']!({ file: true });

  expect(r.isError).toBeFalsy();
  expect(readFileSync(previo, 'utf8')).toBe('el del cuatrimestre pasado, con mis anotaciones');
  const nuevo = join(DIR, 'cronograma-inscripcion (2).png');
  expect(datos(r).archivo).toBe(nuevo);
  expect(new Uint8Array(readFileSync(nuevo))).toEqual(imagen);
});

it('la semana guardada dos veces en el mismo minuto deja los archivos de las dos', async () => {
  const clase = { codigo: '9.9.001', materia: 'MATERIA FICTICIA', sede: 'SEDE FICTICIA', clase: '1234', turno: 'NOCHE', dias: ['L'], horario: '18:30 - 22:30', desde: '2030-03-18', hasta: '2030-07-05' };
  const wc = {
    historial: async () => ({ carrera: 'LIC. DE PRUEBA', plan: '1', promedio: null, materias: [] }),
    correlativas: async () => ({ plan: '1', materias: [{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA', anio: '1° Año', cuatrimestre: null, anteriores: [] }] }),
    ofertaMaterias: async () => [{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA' }],
    oferta: async () => [clase],
  };
  const abiertos: string[] = [];
  const tools = registrar((s) => registerPlanCuatrimestreTools(s, new Set(['webcampus.leer']) as never, wc as never, { linkProgramacion: async () => '/x' } as never, undefined, async (ruta) => { abiertos.push(ruta); }));
  const antes = new Set(readdirSync(DIR));

  const a = datos(await tools['uade_plan_next_term']!({ subjects: ['9.9.001'], file: true })).archivos;
  const htmlDeLaPrimera = readFileSync(a.html, 'utf8');
  const b = datos(await tools['uade_plan_next_term']!({ subjects: ['9.9.001'], file: true })).archivos;

  const sello = '203003101500'; // la hora del sello va en UTC
  expect(readdirSync(DIR).filter((f) => !antes.has(f)).sort()).toEqual([`semana-${sello} (2).html`, `semana-${sello} (2).ics`, `semana-${sello}.html`, `semana-${sello}.ics`]);
  expect(a).toMatchObject({ html: join(DIR, `semana-${sello}.html`), calendario: join(DIR, `semana-${sello}.ics`) });
  expect(b).toMatchObject({ html: join(DIR, `semana-${sello} (2).html`), calendario: join(DIR, `semana-${sello} (2).ics`) });
  expect(readFileSync(a.html, 'utf8')).toBe(htmlDeLaPrimera);
  expect(abiertos).toEqual([a.html, b.html]);
});
