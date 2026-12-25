// #157: cuando la renovación sin ventana no alcanza (Microsoft pide la clave), cada intento espera
// hasta 45 s. Una pregunta hace varios pedidos: se intenta una vez y los demás informan la sesión
// vencida sin volver a esperar.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Carpeta de datos temporal, llavero en memoria, sin navegador y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-renovacion-'));
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { llavero: new Map<string, string>(), lanzar: null as null | (() => unknown) };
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
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async () => { if (!amb.lanzar) throw new Error('sin navegador en este test'); return amb.lanzar(); } } }));

type R = { content: { type: string; text: string }[]; isError?: boolean };
function servidorFalso() {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } };
  return { server: server as never, tools };
}
const sesion = (cuenta: string, cookie: string) => amb.llavero.set(`uade-mcp/${cuenta}`, JSON.stringify({ cookie, savedAt: '2030-01-01T00:00:00.000Z' }));
const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
const alLogin = (u: URL) => new Response(null, { status: 302, headers: { location: `${u.origin}${u.host.startsWith('insc') ? '/Account/Login' : '/Login.aspx'}` } });
const empezar = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
const MINUTO = 60 * 1000;
// La copia local y el recuerdo del intento fallido viven en los módulos: cada test arranca de cero.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.llavero.clear(); amb.lanzar = null; });

// Todo pedido termina en la página de login: la sesión está vencida.
const todoVencido = () => vi.stubGlobal('fetch', async (u: URL) => (/login/i.test(u.pathname) ? new Response('login') : alLogin(u)));

describe('ventanas de inscripción con la sesión vencida', () => {
  it('si la renovación no alcanza, un pedido intenta renovar una sola vez', async () => {
    sesion('inscripciones', 'a=1');
    todoVencido();
    const { setRenovador } = await import('../src/net/session.js');
    const { Inscripciones } = await import('../src/sources/inscripciones/index.js');
    const renovar = vi.fn(async () => false);
    setRenovador(renovar);
    await expect(new Inscripciones().ventanas()).rejects.toThrow('No hay sesión');
    expect(renovar).toHaveBeenCalledTimes(1);
  });

  it('si la renovación termina bien pero el sitio sigue mandando al login, tampoco se repite', async () => {
    sesion('inscripciones', 'a=1');
    todoVencido();
    const { setRenovador } = await import('../src/net/session.js');
    const { Inscripciones } = await import('../src/sources/inscripciones/index.js');
    const renovar = vi.fn(async () => true);
    setRenovador(renovar);
    await expect(new Inscripciones().ventanas()).rejects.toThrow('No hay sesión');
    expect(renovar).toHaveBeenCalledTimes(1);
  });

  it('si el sitio contesta 500 por la sesión vencida, renueva una vez y repite el pedido', async () => {
    sesion('inscripciones', 'a=vieja');
    const pedidos: string[] = [];
    vi.stubGlobal('fetch', async (u: URL, init: RequestInit) => {
      const nueva = new Headers(init.headers).get('cookie') === 'a=nueva';
      pedidos.push(`${u.pathname} ${nueva ? 'nueva' : 'vieja'}`);
      if (u.pathname === '/Home/ValidarUsuario') return new Response(String(nueva));
      return nueva ? new Response(fx('inscripciones/obtener.html')) : new Response('error', { status: 500 });
    });
    const { setRenovador } = await import('../src/net/session.js');
    const { Inscripciones } = await import('../src/sources/inscripciones/index.js');
    const renovar = vi.fn(async () => { sesion('inscripciones', 'a=nueva'); return true; });
    setRenovador(renovar);
    expect((await new Inscripciones().ventanas()).length).toBeGreaterThan(0);
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(pedidos).toEqual(['/Home/ObtenerInscripciones vieja', '/Home/ValidarUsuario vieja', '/Home/ObtenerInscripciones nueva']);
  });
});

describe('una pregunta con varios pedidos vencidos', () => {
  it('uade_enrollment_schedule con copia guardada: un solo intento, y contesta con la copia', async () => {
    empezar('2030-03-01T10:00:00Z');
    sesion('webcampus', 'a=1'); sesion('inscripciones', 'a=1');
    let vencida = false;
    vi.stubGlobal('fetch', async (u: URL, init: RequestInit) => {
      const p = u.pathname.toLowerCase();
      if (/login/.test(p)) return new Response('login');
      if (vencida) return alLogin(u);
      if (u.host.startsWith('insc')) return p === '/' ? new Response(fx('inscripciones/home.html')) : p.startsWith('/content') ? new Response(fx('webcampus/banner.png')) : new Response(fx('inscripciones/obtener.html'));
      if (p === '/homewc.aspx') return new Response(fx('webcampus/homewc.html'));
      if (p === '/home.aspx') return new Response(fx('webcampus/cursada.html'));
      return new Response(fx(init.method === 'POST' ? 'webcampus/historial.html' : 'webcampus/planes.html'));
    });
    const { setRenovador } = await import('../src/net/session.js');
    const { server, tools } = servidorFalso();
    (await import('../src/tools/inscripciones.js')).registerInscripcionesTools(server, new Set(['pia.leer']) as never);
    expect((await tools.uade_enrollment_schedule!({ file: false })).isError).toBeFalsy();
    vencida = true; vi.setSystemTime(new Date('2030-03-03T10:00:00Z'));
    const renovar = vi.fn(async () => false);
    setRenovador(renovar);
    const r = await tools.uade_enrollment_schedule!({ file: false });
    expect(r.content[0]!.text).toContain('copia guardada');
    expect(renovar).toHaveBeenCalledTimes(1);
  });

  it('el intento fallido se recuerda dos minutos; después se vuelve a probar', async () => {
    empezar('2030-03-01T10:00:00Z');
    sesion('webcampus', 'a=1');
    todoVencido();
    const { setRenovador, SessionExpiredError } = await import('../src/net/session.js');
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    const renovar = vi.fn(async () => false);
    setRenovador(renovar);
    const wc = new WebCampusClient();
    const pedir = () => expect(wc.get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    await pedir();
    vi.setSystemTime(Date.now() + 2 * MINUTO - 1000);
    await pedir();
    expect(renovar).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1000);
    await pedir();
    expect(renovar).toHaveBeenCalledTimes(2);
  });
});

// Navegador simulado en el que el inicio de sesión termina bien y WebCampus entrega su cookie.
function navegadorQueEntra() {
  let url = 'about:blank';
  const page = {
    goto: async (u: string) => { url = u; },
    url: () => url,
    click: async () => {},
    bringToFront: async () => {},
    waitForURL: async () => {},
    waitForLoadState: async () => {},
    getByRole: () => { const l = { or: () => l, first: () => l, click: async () => {} }; return l; },
    close: async () => {},
  };
  return { pages: () => [page], cookies: async (origen: string) => (origen.includes('webcampus') ? [{ name: 'sessionuade', value: 'nueva' }] : []), close: async () => {} };
}

describe('después de un intento fallido', () => {
  it('iniciar sesión no espera (es lo que hace uade_login) y, si termina bien, el vencimiento siguiente renueva solo', async () => {
    empezar('2030-03-01T10:00:00Z');
    sesion('webcampus', 'a=1');
    todoVencido();
    const { setRenovador, SessionExpiredError } = await import('../src/net/session.js');
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    const { iniciarSesion } = await import('../src/auth/login.js');
    const renovar = vi.fn(async () => false);
    setRenovador(renovar);
    const wc = new WebCampusClient();
    await expect(wc.get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    expect(renovar).toHaveBeenCalledTimes(1);

    amb.lanzar = navegadorQueEntra;
    expect((await iniciarSesion({ interactivo: true })).ok).toBe(true);

    await expect(wc.get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    expect(renovar).toHaveBeenCalledTimes(2);
  });
});
