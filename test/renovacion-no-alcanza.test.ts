// #208: la renovación dice que alcanzó y el pedido repetido encuentra la sesión vencida igual. Tiene
// que dejar el mismo recuerdo de dos minutos que una renovación fallida: si no, cada pedido de la
// misma pregunta vuelve a esperar una renovación que no arregla nada.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sin navegador real: el inicio de sesión corre entero contra uno simulado.
const amb = vi.hoisted(() => {
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  return { lanzar: null as null | (() => unknown) };
});
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async () => { if (!amb.lanzar) throw new Error('sin navegador en este test'); return amb.lanzar(); } } }));

import { iniciarSesion } from '../src/auth/login.js';
import { olvidarRenovacionFallida, SessionExpiredError, setRenovador } from '../src/net/session.js';
import { WebCampusClient, type SessionStore } from '../src/sources/webcampus/client.js';

const MINUTO = 60 * 1000;
beforeEach(() => { olvidarRenovacionFallida(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-03-01T10:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setRenovador(null); amb.lanzar = null; });

// WebCampus acepta solo la cookie `sirve`; con cualquier otra manda al login.
function webcampus() {
  const s = { cookie: 'sessionuade=vieja', sirve: null as string | null, pedidos: 0 };
  const store: SessionStore = { load: () => s.cookie, save: (c) => { s.cookie = c; } };
  vi.stubGlobal('fetch', async (u: URL, init: RequestInit) => {
    s.pedidos++;
    if (u.pathname === '/Login.aspx') return new Response('login');
    return new Headers(init.headers).get('cookie') === s.sirve ? new Response('<html>ok</html>') : new Response(null, { status: 302, headers: { location: '/Login.aspx' } });
  });
  const wc = new WebCampusClient(store);
  return { s, pedir: () => wc.get('/HomeWC.aspx'), vencido: () => expect(wc.get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError) };
}

describe('la renovación dice que alcanzó y la sesión sigue vencida', () => {
  it('dos pedidos seguidos renuevan una sola vez, y el segundo informa la sesión vencida sin reintentar', async () => {
    const { s, vencido } = webcampus();
    const renovar = vi.fn(async () => true);
    setRenovador(renovar);
    await vencido();
    expect(s.pedidos).toBe(4); // la página y el login, dos veces
    await vencido();
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(s.pedidos).toBe(6); // el segundo: la página y el login, una vez
  });

  it('pasados los dos minutos se vuelve a intentar', async () => {
    const { vencido } = webcampus();
    const renovar = vi.fn(async () => true);
    setRenovador(renovar);
    await vencido();
    vi.setSystemTime(Date.now() + 2 * MINUTO - 1000);
    await vencido();
    expect(renovar).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1000);
    await vencido();
    expect(renovar).toHaveBeenCalledTimes(2);
  });

  it('después de iniciar sesión (es lo que hace uade_login) se vuelve a intentar', async () => {
    const { vencido } = webcampus();
    const renovar = vi.fn(async () => true);
    setRenovador(renovar);
    await vencido();
    await vencido();
    expect(renovar).toHaveBeenCalledTimes(1);

    let url = 'about:blank';
    const boton = { or: () => boton, first: () => boton, click: async () => {} };
    const page = { goto: async (u: string) => { url = u; }, url: () => url, click: async () => {}, bringToFront: async () => {}, waitForURL: async () => {}, waitForLoadState: async () => {}, getByRole: () => boton };
    amb.lanzar = () => ({ pages: () => [page], cookies: async (o: string) => (o.includes('webcampus') ? [{ name: 'sessionuade', value: 'nueva' }] : []), close: async () => {} });
    expect((await iniciarSesion({ interactivo: true })).ok).toBe(true);

    await vencido();
    expect(renovar).toHaveBeenCalledTimes(2);
  });
});

it('una renovación que sí arregla la sesión no deja recuerdo: si vence de nuevo enseguida, renueva', async () => {
  const { s, pedir } = webcampus();
  let n = 0;
  const renovar = vi.fn(async () => { s.cookie = s.sirve = `sessionuade=n${++n}`; return true; });
  setRenovador(renovar);
  expect((await pedir()).html).toContain('ok');
  s.sirve = null; // venció otra vez, dentro de los dos minutos
  expect((await pedir()).html).toContain('ok');
  expect(renovar).toHaveBeenCalledTimes(2);
});
