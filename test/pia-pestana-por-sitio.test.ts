// Exámenes y materias van cada uno en su pestaña: la pantalla final de uno (la que espera que la persona
// apriete Finalizar) no la tapa ningún otro pedido. Con las tools y paginaInscripciones de verdad, en un
// navegador real con perfil temporal; todo pedido a UADE se contesta acá con fixtures sintéticas.
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserContext, Page, Route } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { registerPiaTools } from '../src/tools/pia.js';

const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-pestanas-'));
  return { home: process.env.UADE_MCP_HOME, llavero: new Map<string, string>(), ctx: null as BrowserContext | null, preparar: null as null | ((c: BrowserContext) => Promise<void>) };
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { return amb.llavero.get(this.k) ?? null; }
    setPassword(v: string) { amb.llavero.set(this.k, v); }
    deletePassword() { return amb.llavero.delete(this.k); }
  },
}));
// El navegador es el real, pero oculto, sin salida a internet y con las respuestas de este archivo.
// ignoreDefaultArgs se anula para que arranque con el llavero de mentira de Playwright y no con el del
// sistema: el perfil es temporal y los datos son inventados.
vi.mock('playwright-core', async (importar) => {
  const real = await importar<typeof import('playwright-core')>();
  return { ...real, chromium: { launchPersistentContext: async (dir: string, op: { args: string[] }) => {
    amb.ctx = await real.chromium.launchPersistentContext(dir, { ...op, ignoreDefaultArgs: undefined, headless: !process.env.UADE_VISIBLE, args: [...op.args, '--host-resolver-rules=MAP * ~NOTFOUND'] });
    await amb.preparar!(amb.ctx);
    return amb.ctx;
  } } };
});

const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');
const navegador = elegirNavegador();
const posts: { path: string; claves: string[] }[] = [];
const seleccionar = (codigo: string, grilla: boolean, alerta: boolean) => fx('pia-examen/seleccionar.html')
  .replace('{{CODIGO}}', codigo).replace('{{NOMBRE}}', codigo ? 'MATERIA FICTICIA PREVIO' : '')
  .replace('{{GRILLA}}', grilla ? fx('pia-examen/grilla.html') : '')
  .replace('{{SCRIPT}}', alerta ? '<script>alert("Se ha agregado la clase al carrito")</script>' : '');

function responder(host: string, path: string, body: URLSearchParams | null): string | null {
  const ir = (a: string) => `<script>location.replace(${JSON.stringify(a)})</script>`;
  if (host === 'inscripciones.uade.edu.ar') return '<p>Inscripciones</p>';
  if (body) posts.push({ path, claves: [...body.keys()] });
  const boton = [...(body?.keys() ?? [])].find((k) => /\$(btn[A-Za-z]+|ctl01)(\.x)?$/.test(k))?.replace(/\.x$/, '').split('$').pop();
  if (host === 'pia.uade.edu.ar') {
    if (/InscripcionAgregar/.test(path)) return fx('pia-examen/agregar.html');
    if (/TerminosYCondicionesTexto/.test(path)) return fx('pia-examen/terminos.html');
    if (!/ExamenSeleccionarClase/.test(path)) return null;
    if (boton === 'btnConfirmarCarrito') return ir('/Pia/Vistas/Inscripcion/TerminosYCondicionesTexto.aspx?param=FICTICIO');
    return seleccionar(body?.get('ctl00$ContentPlaceHolder1$pesMateria$TextBoxCodigo') ?? '', !!boton && boton !== 'ctl01', boton === 'btnAgregarCarrito');
  }
  if (host === 'inscripcionespia.uade.edu.ar') {
    if (/InscripcionFinalizar/.test(path)) return fx('pia/finalizar-dos.html');
    if (!/InscripcionClaseBuscar/.test(path)) return null;
    if (boton === 'btnConfirmarCarrito') return ir('/InscripcionFinalizar.aspx?param=FICTICIO');
    return fx(`pia/${!boton ? 'buscar' : boton === 'btnSeleccionarMaterias' ? 'materias' : boton === 'btnBuscar' ? 'clases' : 'clases-carrito'}.html`);
  }
  return null;
}
amb.preparar = async (c) => c.route('**/*', async (r: Route) => {
  const u = new URL(r.request().url());
  const body = r.request().method() === 'POST' ? new URLSearchParams(r.request().postData() ?? '') : null;
  const html = responder(u.hostname, u.pathname, body);
  await (html === null ? r.abort() : r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
});

const EXAMEN = '9.9.131', CLASE = '9.9.102';
const wc = {
  historial: async () => ({ materias: [{ codigo: EXAMEN, nombre: 'PREVIO', situacion: 'final_pendiente', fechaRegularizacion: '2030-07-01', vencimientoRegularidad: null }] }),
  correlativas: async () => ({ plan: '1', materias: [{ codigo: EXAMEN, nombre: 'PREVIO', anio: null, cuatrimestre: null, anteriores: [] }] }),
  examenesPrevios: async () => ({ archivo: 'x', filtro: '', examenes: [{ codigo: EXAMEN, materia: 'PREVIO', sede: 'CENTRO', fecha: '2031-11-12', hora: '15:30' }] }),
  oferta: async () => [{ codigo: CLASE, materia: 'DOS', sede: 'PLAYA', clase: '1616', turno: 'INTENSIVO', dias: ['L'], horario: '07:00 - 17:30', desde: '2031-01-18', hasta: '2031-01-23' }],
};
const v = (tipo: string, nombre: string, link: string) => ({ sede: null, nombre, tipo, abierta: true, desde: null, hasta: null, link });
const insc = {
  linkProgramacion: async () => 'x',
  ventanas: async () => [
    v('examenes', 'Previos', 'https://pia.uade.edu.ar/Pia/Vistas/Inscripcion/InscripcionAgregar.aspx?param=FICTICIO'),
    v('inscripcion', 'Verano', 'https://inscripcionespia.uade.edu.ar/InscripcionClaseBuscar.aspx?param=FICTICIO'),
  ],
};

type R = { content: { text: string }[]; isError?: boolean };
const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
const llamar = async (n: string, a: Record<string, unknown> = {}) => {
  const r = await tools[n]!(a);
  expect(r.isError, r.content[0]!.text).toBeFalsy();
};
const examen = () => llamar('pia_add_to_cart', { kind: 'exam', subject: EXAMEN, classNumber: '21975' });
const materia = () => llamar('pia_add_to_cart', { kind: 'class', subject: CLASE, classNumber: '1616', shift: 'INTENSIVO' });
const en = (re: RegExp): Page[] => amb.ctx!.pages().filter((p) => re.test(p.url()));
const TERMINOS = /TerminosYCondicionesTexto/, FINALIZAR = /InscripcionFinalizar/;

beforeAll(() => {
  const server = {
    registerTool: (n: string, _c: unknown, cb: (a: Record<string, unknown>, e: { signal: AbortSignal }) => Promise<R>) => { tools[n] = (a) => cb(a, { signal: new AbortController().signal }); },
    server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput: async () => ({ action: 'accept', content: { confirmo: true } }) },
  };
  registerPiaTools(server as never, new Set(['pia.leer', 'pia.carrito']) as never, wc as never, insc as never, {} as never);
});
afterEach(async () => { posts.length = 0; await amb.ctx?.close(); amb.ctx = null; });
afterAll(async () => { const { rmSync } = await import('node:fs'); rmSync(amb.home, { recursive: true, force: true }); });

describe.skipIf(!navegador)('una pestaña para exámenes y otra para materias', { timeout: 60_000 }, () => {
  it('examen y después materia: quedan las dos pantallas finales, sin tocar términos ni Finalizar', async () => {
    await examen();
    await materia();
    expect(en(TERMINOS)).toHaveLength(1);
    expect(en(FINALIZAR)).toHaveLength(1);
    for (const p of [...en(TERMINOS), ...en(FINALIZAR)]) expect(await p.locator('input[type=checkbox]').first().isChecked()).toBe(false);
    expect(posts.some((p) => TERMINOS.test(p.path) || FINALIZAR.test(p.path) || p.claves.some((k) => /Finalizar|Continuar|chk(Terminos|Acepto)/.test(k)))).toBe(false);
  });

  it('en el otro orden también, y abrir el sitio de inscripciones después no tapa ninguna', async () => {
    await materia();
    await examen();
    await llamar('uade_open_enrollment_site');
    expect(en(TERMINOS)).toHaveLength(1);
    expect(en(FINALIZAR)).toHaveLength(1);
    expect(en(/^https:\/\/inscripciones\.uade\.edu\.ar\/$/)).toHaveLength(1);
  });

  it('un segundo examen reusa la pestaña de exámenes: nunca dos pantallas finales del mismo carrito', async () => {
    await materia();
    await examen();
    await examen();
    expect(en(TERMINOS)).toHaveLength(1);
    expect(en(FINALIZAR)).toHaveLength(1);
    expect(amb.ctx!.pages()).toHaveLength(2);
  });

  it('si la persona cerró la pestaña de exámenes, el siguiente abre otra y no usa la de materias', async () => {
    await examen();
    await materia();
    await en(TERMINOS)[0]!.close();
    await examen();
    expect(en(TERMINOS)).toHaveLength(1);
    expect(en(FINALIZAR)).toHaveLength(1);
  });

  it('si cerró la ventana entera, el siguiente pedido abre una nueva, sin las pantallas viejas que reabre el navegador', async () => {
    await examen();
    await materia();
    await amb.ctx!.close();
    await examen();
    expect(en(TERMINOS)).toHaveLength(1);
    expect(amb.ctx!.pages()).toHaveLength(1);
  });
});
