// Renovación automática de sesión y la tool uade_login (con login simulado: no abre navegadores).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { iniciarSesion } from '../src/auth/login.js';
import { olvidarRenovacionFallida, setRenovador, SessionExpiredError } from '../src/net/session.js';
import { WebCampusClient, type SessionStore } from '../src/sources/webcampus/client.js';
import { registerLoginTools } from '../src/tools/login.js';

// Para los casos que corren el inicio de sesión de verdad: el navegador es siempre uno simulado.
const amb = vi.hoisted(() => {
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  return { lanzar: null as null | (() => Promise<unknown>) };
});
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async () => { if (!amb.lanzar) throw new Error('sin navegador en este test'); return amb.lanzar(); } } }));

afterEach(() => { vi.unstubAllGlobals(); setRenovador(null); olvidarRenovacionFallida(); vi.useRealTimers(); amb.lanzar = null; });

const store = (): SessionStore & { cookie: string | null } => {
  const s = { cookie: null as string | null, load: () => s.cookie, save: (c: string) => { s.cookie = c; } };
  return s;
};

describe('renovación automática', () => {
  it('con la sesión vencida, renueva una vez y reintenta con la cookie nueva', async () => {
    const cookies: (string | null)[] = [];
    vi.stubGlobal('fetch', async (input: URL, init: RequestInit) => { cookies.push(new Headers(init.headers).get('cookie')); return new Response('<html>ok</html>'); });
    const s = store();
    const renovador = vi.fn(async () => { s.cookie = 'sessionuade=nueva'; return true; });
    setRenovador(renovador);
    const page = await new WebCampusClient(s).get('/HomeWC.aspx');
    expect(page.html).toContain('ok');
    expect(renovador).toHaveBeenCalledTimes(1);
    expect(cookies).toEqual(['sessionuade=nueva']);
  });

  it('si la renovación no alcanza, informa la sesión vencida (y no entra en bucle)', async () => {
    vi.stubGlobal('fetch', async () => new Response('x'));
    const renovador = vi.fn(async () => false);
    setRenovador(renovador);
    await expect(new WebCampusClient(store()).get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    expect(renovador).toHaveBeenCalledTimes(1);
  });

  it('si la renovación dice que alcanzó y la sesión sigue vencida: una renovación, un reintento y sesión vencida', async () => {
    olvidarRenovacionFallida(); // el test de arriba deja el recuerdo de dos minutos, y con él no se llega a renovar
    // WebCampus manda al login con cualquier cookie: la renovación "funcionó" y no arregló nada.
    const pedidos: string[] = [];
    vi.stubGlobal('fetch', async (input: URL) => {
      pedidos.push(new URL(input).pathname);
      return new URL(input).pathname === '/Login.aspx' ? new Response('<html>login</html>') : new Response(null, { status: 302, headers: { location: '/Login.aspx' } });
    });
    const s = store();
    s.cookie = 'sessionuade=vencida';
    const renovador = vi.fn(async () => { s.cookie = 'sessionuade=tampoco'; return true; });
    setRenovador(renovador);
    await expect(new WebCampusClient(s).get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    expect(renovador).toHaveBeenCalledTimes(1);
    expect(pedidos).toEqual(['/HomeWC.aspx', '/Login.aspx', '/HomeWC.aspx', '/Login.aspx']);
  });
});

describe('uade_login', () => {
  type Handler = (args: Record<string, never>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
  // Con un navegador presente: el caso sin navegador está en navegador.test.ts.
  const deps = { navegador: () => ({ ruta: '/x/Google Chrome', origen: 'instalado' as const, nombre: 'Google Chrome' }), descargar: async () => {}, descripcion: () => '' };
  const armar = (login: (op: { interactivo: boolean }) => Promise<{ ok: boolean; guardadas: string[]; motivo?: string }>) => {
    const tools: Record<string, Handler> = {};
    const prompts: string[] = [];
    const fake = { registerTool: (n: string, _c: unknown, cb: Handler) => { tools[n] = cb; }, registerPrompt: (n: string) => prompts.push(n) } as unknown as McpServer;
    registerLoginTools(fake, login, deps);
    return { tool: tools.uade_login!, prompts };
  };

  it('primero intenta sin ventana; si alcanza, no abre nada', async () => {
    const login = vi.fn(async () => ({ ok: true, guardadas: ['WebCampus', 'Inscripciones'] }));
    const { tool, prompts } = armar(login);
    const r = await tool({});
    expect(r.content[0]!.text).toContain('sin ventana');
    expect(login).toHaveBeenCalledWith({ interactivo: false });
    expect(login).toHaveBeenCalledTimes(1);
    expect(prompts).toEqual(['login']);
  });

  it('si no alcanza, abre la ventana, vuelve enseguida y no abre dos veces', async () => {
    let terminar!: (r: { ok: boolean; guardadas: string[] }) => void;
    const login = vi.fn(async (op: { interactivo: boolean }) => op.interactivo ? new Promise<{ ok: boolean; guardadas: string[] }>((res) => { terminar = res; }) : { ok: false, guardadas: [], motivo: 'Microsoft pidió clave' });
    const { tool } = armar(login);
    const r1 = await tool({});
    expect(r1.content[0]!.text).toMatch(/Microsoft pidió clave.*Se abrió la ventana/s);
    expect(r1.content[0]!.text).toContain('Nunca tu contraseña');
    const r2 = await tool({});
    expect(r2.content[0]!.text).toContain('ya está abierta');
    expect(login).toHaveBeenCalledTimes(2);
    terminar({ ok: true, guardadas: ['WebCampus'] });
  });

  // #200: el intento sin ventana puede tardar 45 s; si uno acaba de fallar, este va a fallar igual.
  describe('si un intento sin ventana falló hace menos de dos minutos', () => {
    const MINUTO = 60 * 1000;
    const NO_ALCANZA = { ok: false, guardadas: [], motivo: 'Microsoft pidió clave' };
    // Una tool encuentra la sesión vencida y la renovación automática no alcanza.
    const vencer = async () => {
      vi.stubGlobal('fetch', async () => new Response('x'));
      setRenovador(async () => false);
      await expect(new WebCampusClient(store()).get('/HomeWC.aspx')).rejects.toThrow(SessionExpiredError);
    };
    const queEspera = () => vi.fn((op: { interactivo: boolean }) => op.interactivo ? new Promise<typeof NO_ALCANZA>(() => {}) : Promise.resolve(NO_ALCANZA));

    it('abre la ventana directamente y dice que no se pudo renovar sola', async () => {
      await vencer();
      const login = queEspera();
      const r = await armar(login).tool({});
      expect(login.mock.calls).toEqual([[{ interactivo: true }]]);
      expect(r.content[0]!.text).toMatch(/^No se pudo renovar sola hace un momento\. Se abrió la ventana/);
    });

    it('pasados los dos minutos vuelve a probar primero sin ventana', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-03-01T10:00:00Z') });
      await vencer();
      vi.setSystemTime(Date.now() + 2 * MINUTO);
      const login = queEspera();
      await armar(login).tool({});
      expect(login.mock.calls).toEqual([[{ interactivo: false }], [{ interactivo: true }]]);
    });
  });

  // #133: la ventana puede no abrirse nunca, o abrirse y que el login falle después.
  const DICE_QUE_ABRIO = /se abrió la ventana|ya está abierta/i;
  // Un navegador que abre y espera a la persona hasta que se llama a `terminar`; WebCampus no da cookies.
  const ventanaQueEspera = () => {
    let terminar!: () => void;
    const espera = new Promise<void>((res) => { terminar = res; });
    const page = { goto: async () => {}, bringToFront: async () => {}, click: async () => {}, waitForURL: () => espera };
    return { ctx: { pages: () => [page], cookies: async () => [], close: async () => {} }, terminar };
  };

  it('si el navegador no arranca, lo dice con el motivo y ninguna respuesta afirma que se abrió la ventana', async () => {
    amb.lanzar = async () => { throw new Error('browserType.launchPersistentContext: Target page, context or browser has been closed\nMissing X server or $DISPLAY\nhttps://ejemplo.invalid/entrar?firma=FICTICIA'); };
    const { tool } = armar(iniciarSesion);
    for (let i = 0; i < 3; i++) {
      const r = await tool({});
      expect(r.content[0]!.text).toContain('Missing X server or $DISPLAY');
      expect(r.content[0]!.text).not.toMatch(DICE_QUE_ABRIO);
      expect(r.content[0]!.text).not.toContain('FICTICIA');
      expect(r.isError).toBe(true);
    }
  });

  it('si el navegador arranca, contesta que se abrió sin esperar a que la persona termine', async () => {
    const { ctx, terminar } = ventanaQueEspera();
    amb.lanzar = async () => ctx;
    const { tool } = armar(iniciarSesion);
    const r = await tool({});
    expect(r.isError).toBeFalsy();
    expect(r.content[0]!.text).toContain('Se abrió la ventana');
    expect((await tool({})).content[0]!.text).toContain('ya está abierta');
    terminar();
    await vi.waitFor(async () => expect((await tool({})).content[0]!.text).toContain('WebCampus no entregó la cookie de sesión'));
  });

  it('si el navegador tarda en arrancar, contesta igual y no afirma que se abrió hasta que se abre', async () => {
    vi.useFakeTimers();
    const { ctx, terminar } = ventanaQueEspera();
    let arrancar!: () => void;
    amb.lanzar = () => new Promise((res) => { arrancar = () => res(ctx); });
    const { tool } = armar(iniciarSesion);
    const primera = tool({});
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await primera).content[0]!.text).not.toMatch(DICE_QUE_ABRIO);
    const segunda = tool({});
    await vi.advanceTimersByTimeAsync(1000);
    arrancar();
    expect((await segunda).content[0]!.text).toContain('Se abrió la ventana');
    terminar();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('si el navegador tarda y al final no arranca, la llamada siguiente da el motivo sin hablar de una ventana abierta', async () => {
    vi.useFakeTimers();
    let fallar!: (e: Error) => void;
    amb.lanzar = () => new Promise((_, rej) => { fallar = rej; });
    const { tool } = armar(iniciarSesion);
    const primera = tool({});
    await vi.advanceTimersByTimeAsync(10_000);
    await primera;
    fallar(new Error('Missing X server or $DISPLAY'));
    await vi.advanceTimersByTimeAsync(0);
    const r = await tool({});
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('Missing X server or $DISPLAY');
    expect(r.content[0]!.text).not.toMatch(/se abrió|abierta|se cerró/i);
  });

  it('si el login falla después de abrir la ventana, la llamada siguiente cuenta el motivo una vez y la otra vuelve a abrir', async () => {
    let fallar!: (e: Error) => void;
    const login = vi.fn((op: { interactivo: boolean }) => op.interactivo ? new Promise<{ ok: boolean; guardadas: string[] }>((_, rej) => { fallar = rej; }) : Promise.resolve({ ok: false, guardadas: [] }));
    const { tool } = armar(login);
    expect((await tool({})).content[0]!.text).toContain('Se abrió la ventana');
    fallar(new Error('page.goto: net::ERR_FAILED en https://ejemplo.invalid/entrar?firma=FICTICIA'));
    await new Promise((r) => setTimeout(r, 0));
    const r = await tool({});
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('net::ERR_FAILED en https://ejemplo.invalid/entrar');
    expect(r.content[0]!.text).not.toMatch(/FICTICIA|se abrió la ventana/i);
    expect(login).toHaveBeenCalledTimes(2); // contar el motivo no abre nada
    expect((await tool({})).content[0]!.text).toContain('Se abrió la ventana');
    expect(login).toHaveBeenCalledTimes(4);
  });

  it('si el intento sin ventana se corta con un error, lo cuenta sin la query de la URL', async () => {
    const login = vi.fn(async () => { throw new Error('page.goto: net::ERR_FAILED en https://ejemplo.invalid/entrar?firma=FICTICIA'); });
    const r = await armar(login).tool({});
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('net::ERR_FAILED en https://ejemplo.invalid/entrar');
    expect(r.content[0]!.text).not.toContain('FICTICIA');
    expect(login).toHaveBeenCalledTimes(1);
  });
});
