// #132: con la ventana de inicio de sesión abierta, una consulta con la sesión vencida contesta enseguida
// que hay que terminar ahí, en vez de esperar hasta 10 minutos.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Carpeta de datos temporal, llavero en memoria, sin navegador y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-login-'));
  process.env.UADE_MCP_HOME = home;
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  process.env.UADE_MCP_AVISO_VERSION = '0';
  return { home, llavero: new Map<string, string>(), lanzados: [] as Lanzado[], arranque: null as null | Promise<void> };
});
// Cada navegador que se abre: si es con ventana y cómo hacer que falle la espera (la persona no entró).
interface Lanzado { conVentana: boolean; rendirse: () => void }
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { return amb.llavero.get(this.k) ?? null; }
    setPassword(v: string) { amb.llavero.set(this.k, v); }
    deletePassword() { return amb.llavero.delete(this.k); }
  },
}));
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async (_dir: string, op: { headless: boolean }) => {
  let rendirse!: () => void;
  const espera = new Promise<never>((_res, rej) => { rendirse = () => rej(new Error('pasó el tiempo')); });
  espera.catch(() => {});
  amb.lanzados.push({ conVentana: !op.headless, rendirse });
  await amb.arranque;
  const page = { goto: async () => {}, bringToFront: async () => {}, click: async () => {}, waitForURL: () => espera, url: () => 'https://login.microsoftonline.com/' };
  return { pages: () => [page], close: async () => {} };
} } }));

beforeEach(() => { amb.lanzados.length = 0; amb.arranque = null; mkdirSync(join(amb.home, 'browser-profile', 'Default'), { recursive: true }); });
afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });

async function abrir() {
  const { iniciarSesion } = await import('../src/auth/login.js');
  const { setRenovador } = await import('../src/net/session.js');
  const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
  setRenovador(async () => (await iniciarSesion({ interactivo: false })).ok); // igual que src/index.ts
  return { iniciarSesion, consultar: () => new WebCampusClient().get('/HomeWC.aspx').then(() => 'contestó', (e: Error) => e.message) };
}
// Lo que dio la promesa, o 'sigue esperando' si no terminó después de un rato.
const enseguida = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => { setTimeout(() => r('sigue esperando'), 200); })]);
const lanzados = (n: number) => vi.waitFor(() => expect(amb.lanzados).toHaveLength(n));

describe('con la ventana de inicio de sesión abierta', () => {
  it('una consulta contesta enseguida que hay que terminar en la ventana', async () => {
    const { iniciarSesion, consultar } = await abrir();
    const login = iniciarSesion({ interactivo: true });
    await lanzados(1);
    const r = await enseguida(consultar());
    expect(r).toMatch(/ventana de inicio de sesión está abierta.*volvé a preguntar/);
    expect(r).not.toContain('uade_login'); // no manda a abrir otra
    expect(amb.lanzados.map((l) => l.conVentana)).toEqual([true]);
    amb.lanzados[0]!.rendirse();
    await login;
  });
  it('y no cuenta como una renovación fallida: si la ventana se cierra sin entrar, la consulta siguiente prueba renovar', async () => {
    const { iniciarSesion, consultar } = await abrir();
    const login = iniciarSesion({ interactivo: true });
    await lanzados(1);
    await enseguida(consultar());
    amb.lanzados[0]!.rendirse();
    await login;
    const r = consultar();
    await lanzados(2);
    expect(amb.lanzados[1]!.conVentana).toBe(false);
    amb.lanzados[1]!.rendirse();
    expect(await r).toContain('uade_login');
  });
  it('mientras el navegador arranca no dice que ya está abierta', async () => {
    const { iniciarSesion, consultar } = await abrir();
    let arrancar!: () => void;
    amb.arranque = new Promise((r) => { arrancar = r; });
    const login = iniciarSesion({ interactivo: true });
    await lanzados(1);
    const antes = await enseguida(consultar());
    expect(antes).toMatch(/Se está abriendo la ventana.*volvé a preguntar/);
    expect(antes).not.toContain('está abierta');
    arrancar();
    await login.abierta;
    expect(await enseguida(consultar())).toContain('está abierta');
    amb.lanzados[0]!.rendirse();
    await login;
  });
  it('un reintento que vence con la ventana abierta tampoco cuenta como renovación fallida', async () => {
    const { iniciarSesion } = await abrir();
    const { setRenovador } = await import('../src/net/session.js');
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    const cliente = () => new WebCampusClient({ load: () => 'a=1', save: () => {} });
    const renovar = vi.fn(async () => true);
    setRenovador(renovar);
    let pedidos = 0;
    let login: ReturnType<typeof iniciarSesion> | undefined;
    vi.stubGlobal('fetch', async () => {
      if (++pedidos === 2) { login = iniciarSesion({ interactivo: true }); await login.abierta; }
      return new Response('x', { status: 401 });
    });
    await expect(cliente().get('/a.aspx')).rejects.toThrow('está abierta');
    amb.lanzados[0]!.rendirse();
    await login;
    await expect(cliente().get('/a.aspx')).rejects.toThrow('uade_login');
    expect(renovar).toHaveBeenCalledTimes(2);
  });
  it('pedir la ventana otra vez no abre una segunda', async () => {
    const { iniciarSesion } = await abrir();
    const a = iniciarSesion({ interactivo: true });
    const b = iniciarSesion({ interactivo: true });
    await lanzados(1);
    amb.lanzados[0]!.rendirse();
    expect(await a).toEqual(await b);
    expect(amb.lanzados).toHaveLength(1);
  });
});

describe('durante una renovación sin ventana', () => {
  it('pedir la ventana espera a que termine y después la abre', async () => {
    const { iniciarSesion } = await abrir();
    const silenciosa = iniciarSesion({ interactivo: false });
    await lanzados(1);
    const login = iniciarSesion({ interactivo: true });
    let abierta = false;
    void login.abierta?.then(() => { abierta = true; });
    await enseguida(login);
    expect([amb.lanzados.length, abierta]).toEqual([1, false]); // el perfil está en uso: todavía no
    amb.lanzados[0]!.rendirse();
    expect((await silenciosa).ok).toBe(false);
    await lanzados(2);
    await vi.waitFor(() => expect(abierta).toBe(true));
    expect(amb.lanzados[1]!.conVentana).toBe(true);
    amb.lanzados[1]!.rendirse();
    await login;
  });
  it('si mientras tanto se pide la ventana, la consulta que esperaba no manda a abrir otra', async () => {
    const { iniciarSesion, consultar } = await abrir();
    const r = consultar();
    await lanzados(1);
    const login = iniciarSesion({ interactivo: true });
    expect(await enseguida(consultar())).toMatch(/Se está abriendo la ventana/); // todavía espera a la renovación
    amb.lanzados[0]!.rendirse();
    const m = await r;
    expect(m).toMatch(/ventana de inicio de sesión/);
    expect(m).not.toContain('No hay sesión de WebCampus o venció. Llamá la tool uade_login');
    await lanzados(2);
    amb.lanzados[1]!.rendirse();
    await login;
  });
  it('un intento sin ventana que no alcanzó se recuerda lo haya pedido quien lo haya pedido, también uade_login (#200)', async () => {
    const { iniciarSesion } = await abrir();
    const { renovacionFallidaReciente } = await import('../src/net/session.js');
    expect(renovacionFallidaReciente()).toBe(false);
    const sinVentana = iniciarSesion({ interactivo: false });
    await lanzados(1);
    amb.lanzados[0]!.rendirse();
    expect((await sinVentana).ok).toBe(false);
    expect(renovacionFallidaReciente()).toBe(true);
  });
  it('dos consultas a la vez comparten una sola', async () => {
    const { consultar } = await abrir();
    const dos = Promise.all([consultar(), consultar()]);
    await lanzados(1);
    await enseguida(dos);
    expect(amb.lanzados).toHaveLength(1);
    amb.lanzados[0]!.rendirse();
    expect((await dos).every((m) => m.includes('uade_login'))).toBe(true);
    expect(amb.lanzados).toHaveLength(1);
  });
});
