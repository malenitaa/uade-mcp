// Lo que se corta desde la terminal con el MCP abierto (la sesión, un permiso) queda cortado.
// Carpeta de datos temporal, llavero en memoria y sin red: nada real se toca.
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-al-dia-'));
  process.env.UADE_MCP_HOME = home;
  process.env.UADE_MCP_AVISO_VERSION = '0';
  fs.mkdirSync(path.join(home, 'browser-profile', 'Default'), { recursive: true }); // como si ya hubiera iniciado sesión
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  return { home, llavero: new Map<string, string>(), navegador: null as unknown, alAbrir: () => {}, trasLeer: null as null | (() => void), trasGuardar: null as null | (() => void) };
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { const v = amb.llavero.get(this.k) ?? null; amb.trasLeer?.(); return v; }
    setPassword(v: string) { amb.llavero.set(this.k, v); amb.trasGuardar?.(); }
    deletePassword() { return amb.llavero.delete(this.k); }
  },
}));
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async () => { amb.alAbrir(); return amb.navegador; } } }));
const sesion = (cookie: string) => amb.llavero.set('uade-mcp/webcampus', JSON.stringify({ cookie, savedAt: '2030-01-01T00:00:00.000Z' }));
const guardada = () => { const s = amb.llavero.get('uade-mcp/webcampus'); return s ? (JSON.parse(s) as { cookie: string }).cookie : null; };
beforeEach(() => { amb.llavero.clear(); amb.alAbrir = () => {}; amb.trasLeer = null; amb.trasGuardar = null; vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('una respuesta que llega tarde', () => {
  // Sale un pedido, pasa algo con la sesión y recién después contesta WebCampus, con cookies.
  async function mientras(cambio: () => void) {
    sesion('sesion=A');
    let responder!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => { responder = r; }));
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    const pedido = new WebCampusClient().get('/HomeWC.aspx');
    cambio();
    responder(new Response('<html>ok</html>', { headers: { 'set-cookie': 'extra=1; path=/' } }));
    return (await pedido).html;
  }
  it('después de logout, no vuelve a guardar la sesión', async () => {
    expect(await mientras(() => amb.llavero.clear())).toContain('ok');
    expect(guardada()).toBeNull();
  });
  it('si entró otra persona o la sesión se renovó, no pisa la nueva ni le mezcla cookies', async () => {
    await mientras(() => sesion('sesion=B'));
    expect(guardada()).toBe('sesion=B');
  });
  it('si no cambió nada, guarda las cookies nuevas, como siempre', async () => {
    await mientras(() => {});
    expect(guardada()).toBe('sesion=A; extra=1');
  });
  // WebCampus, las secciones y el calendario usan cada uno su cliente, sobre la misma sesión guardada.
  it('dos pedidos a la vez de la misma sesión, de clientes distintos, guardan las cookies de los dos', async () => {
    sesion('sesion=A');
    const responder: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => { responder.push(r); }));
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    const pedidos = [new WebCampusClient().get('/a.aspx'), new WebCampusClient().get('/b.aspx')];
    await vi.waitFor(() => expect(responder).toHaveLength(2));
    for (const [i, c] of ['x=1', 'y=2'].entries()) {
      responder[i]!(new Response('ok', { headers: { 'set-cookie': `${c}; path=/` } }));
      await pedidos[i];
    }
    expect(guardada()).toBe('sesion=A; x=1; y=2');
  });
  // Otro programa puede cambiar la sesión entre dos lecturas del llavero, en cualquier punto del pedido (son
  // cuatro lecturas). Después de la última ya se guarda: es el instante sin cubrir que cuenta SECURITY.md.
  it('en ningún momento se mezclan las cookies de dos sesiones', async () => {
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    for (let n = 1; n <= 4; n++) {
      sesion('sesion=A');
      const enviadas: string[] = [];
      vi.stubGlobal('fetch', async (_u: URL, i: RequestInit) => {
        const c = new Headers(i.headers).get('cookie')!;
        enviadas.push(c);
        return new Response('ok', { headers: { 'set-cookie': `de=${c.at(-1)}; path=/` } });
      });
      const cliente = new WebCampusClient();
      let lecturas = 0;
      amb.trasLeer = () => { if (++lecturas === n) sesion('sesion=B'); };
      await cliente.get('/a.aspx');
      amb.trasLeer = null;
      expect([enviadas.length, lecturas]).toEqual([1, 4]);
      expect(guardada()).toBe(n < 4 ? 'sesion=B' : 'sesion=A; de=A');
    }
  });
  it('PIA, que arranca sin cookies y las tiene solo en memoria, las sigue guardando', async () => {
    const { memoryStore, SessionClient } = await import('../src/net/session.js');
    const store = memoryStore();
    vi.stubGlobal('fetch', async () => new Response('ok', { headers: { 'set-cookie': 'pia=1; path=/' } }));
    await new SessionClient({ nombre: 'PIA', origin: 'https://inscripcionespia.uade.edu.ar', esLogin: () => false, sesionPorUrl: true }, store).get('/InscripcionClaseBuscar.aspx');
    expect(store.load()).toBe('pia=1');
  });
});

describe('logout mientras la sesión se renueva sola', () => {
  // Navegador de mentira: entra a cada sitio y entrega sus cookies. `alEntrar` corre al llegar a cada uno.
  async function renovar(alEntrar: (sitio: string) => void, interactivo = false) {
    let url = '';
    const page = {
      goto: async (u: string) => { alEntrar(new URL(u).host.split('.')[0]!.replace('www', 'webcampus')); url = u.endsWith('/Login.aspx') ? u.replace('Login', 'HomeWC') : u; },
      url: () => url, click: async () => {}, waitForLoadState: async () => {}, close: async () => {},
      waitForURL: async (ok: (u: URL) => boolean) => { if (!ok(new URL(url))) throw new Error('no llegó'); },
    };
    amb.navegador = { pages: () => [page], cookies: async () => [{ name: '.ASPXAUTH', value: 'nueva' }, { name: 'rtFa', value: 'nueva' }], close: async () => {} };
    Object.assign(page, { bringToFront: async () => {} });
    return (await import('../src/auth/login.js')).iniciarSesion({ interactivo });
  }
  it('sin logout, guarda las tres', async () => {
    sesion('sesion=vencida');
    expect((await renovar(() => {})).guardadas).toEqual(['WebCampus', 'Inscripciones', 'SharePoint']);
  });
  it('sin ninguna sesión guardada al empezar, también', async () => {
    expect((await renovar(() => {})).ok).toBe(true);
    expect(amb.llavero.size).toBe(3);
  });
  it.each(['webcampus', 'inscripciones', 'uadeeduar'])('si el logout llega al entrar a %s, no queda ninguna', async (sitio) => {
    sesion('sesion=vencida');
    const r = await renovar((s) => { if (s === sitio) amb.llavero.clear(); });
    expect([...amb.llavero.keys()]).toEqual([]);
    expect(r.ok).toBe(false);
  });
  it('tampoco si el logout llega con la ventana de inicio de sesión abierta', async () => {
    sesion('sesion=vencida');
    const r = await renovar((s) => { if (s === 'webcampus') amb.llavero.clear(); }, true);
    expect([r.ok, [...amb.llavero.keys()]]).toEqual([false, []]);
  });
  it('ni si llega mientras el navegador está arrancando', async () => {
    sesion('sesion=vencida');
    amb.alAbrir = () => { amb.llavero.clear(); };
    const r = await renovar(() => {});
    expect([r.ok, [...amb.llavero.keys()]]).toEqual([false, []]);
  });
  it('una sesión nueva guardada mientras el navegador arranca también queda', async () => {
    sesion('sesion=vencida');
    amb.alAbrir = () => { sesion('sesion=B'); };
    await renovar(() => {});
    expect(guardada()).toBe('sesion=B');
  });
  // El logout también borra el perfil del navegador: eso lo delata cuando no había sesión que borrar.
  it.each([false, true])('ni si al empezar no había ninguna guardada (con ventana: %s)', async (interactivo) => {
    const perfil = join(amb.home, 'browser-profile');
    const r = await renovar((s) => { if (s === 'webcampus') rmSync(perfil, { recursive: true }); }, interactivo);
    mkdirSync(join(perfil, 'Default'), { recursive: true });
    expect([r.ok, [...amb.llavero.keys()]]).toEqual([false, []]);
  });
  it('si otro programa guardó una sesión nueva mientras se renovaba, queda esa y se puede seguir', async () => {
    sesion('sesion=vencida');
    const r = await renovar((s) => { if (s === 'webcampus') sesion('sesion=B'); });
    expect(guardada()).toBe('sesion=B');
    expect(r).toMatchObject({ ok: true, guardadas: [] });
    expect(amb.llavero.size).toBe(1);
  });
  it('si la cambió después de guardar WebCampus, no le suma Inscripciones ni SharePoint de la anterior', async () => {
    sesion('sesion=vencida');
    await renovar((s) => { if (s === 'inscripciones') sesion('sesion=B'); });
    expect(guardada()).toBe('sesion=B');
    expect(amb.llavero.size).toBe(1);
  });
  it('ni aunque la cambie apenas se guardó WebCampus', async () => {
    sesion('sesion=vencida');
    amb.trasGuardar = () => { amb.trasGuardar = null; sesion('sesion=B'); };
    await renovar(() => {});
    expect(guardada()).toBe('sesion=B');
    expect(amb.llavero.size).toBe(1);
  });
  it('si hay un logout y los otros sitios no abren, no dice que se renovó', async () => {
    sesion('sesion=vencida');
    const r = await renovar((s) => { if (s !== 'webcampus') { amb.llavero.clear(); throw new Error('no abre'); } });
    expect(r.ok).toBe(false);
  });
  it('una cookie que guardó este mismo MCP no corta la renovación', async () => {
    sesion('sesion=vencida');
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    vi.stubGlobal('fetch', async () => new Response('ok', { headers: { 'set-cookie': 'x=1; path=/' } }));
    let pedido: Promise<unknown> | undefined;
    const r = await renovar((s) => { if (s === 'webcampus') pedido ??= new WebCampusClient().get('/a.aspx'); });
    await pedido;
    expect(r.guardadas).toEqual(['WebCampus', 'Inscripciones', 'SharePoint']);
  });
});

describe('permisos con el MCP abierto', () => {
  const permisos = (...p: string[]) => writeFileSync(join(amb.home, 'config.json'), JSON.stringify({ permisos: p }));
  async function abrir() {
    const pedidos: string[] = [];
    vi.stubGlobal('fetch', async (u: URL) => { pedidos.push(u.host); return new Response('error', { status: 500 }); });
    const { crearServidor } = await import('../src/servidor.js');
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const server = await crearServidor({ name: 'uade-mcp', version: 'test' });
    const [c, s] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    await Promise.all([server.connect(s), client.connect(c)]);
    const texto = async () => ((await client.callTool({ name: 'webcampus_terms', arguments: {} })).content as { text: string }[])[0]!.text;
    return { texto, pedidos, revocar: async (p: string) => (await import('../src/cli/index.js')).runCli(['revocar', p]) };
  }

  it('revocar una lectura vale desde la consulta siguiente, y no sale ningún pedido', async () => {
    permisos('webcampus.leer'); sesion('sesion=A');
    const m = await abrir();
    expect(await m.texto()).not.toContain('Falta el permiso');
    m.pedidos.length = 0;
    await m.revocar('webcampus.leer');
    expect(await m.texto()).toContain('Falta el permiso "webcampus.leer"');
    expect(m.pedidos).toEqual([]);
  });
  it('revocar los reportes: el error siguiente ya no se manda', async () => {
    permisos('webcampus.leer', 'reportes.errores'); sesion('sesion=A');
    const m = await abrir();
    await m.revocar('reportes.errores');
    expect(readFileSync(join(amb.home, 'config.json'), 'utf8')).not.toContain('reportes.errores');
    await m.texto();
    await new Promise((r) => setTimeout(r, 50));
    expect(m.pedidos).toContain('www.webcampus.uade.edu.ar');
    expect(m.pedidos).not.toContain('planuade.ar');
  });
  it('habilitar uno sigue pidiendo reiniciar: no se suma solo', async () => {
    permisos('pia.leer'); sesion('sesion=A');
    const m = await abrir();
    permisos('pia.leer', 'webcampus.leer');
    expect(await m.texto()).toContain('Falta el permiso');
  });
  it('uno revocado y vuelto a habilitar también pide reiniciar', async () => {
    permisos('webcampus.leer'); sesion('sesion=A');
    const m = await abrir();
    permisos('pia.leer');
    expect(await m.texto()).toContain('Falta el permiso');
    permisos('webcampus.leer');
    expect(await m.texto()).toContain('Falta el permiso');
  });
  it('borrar la config no devuelve lo revocado', async () => {
    permisos('webcampus.leer'); sesion('sesion=A');
    const m = await abrir();
    permisos('pia.leer');
    expect(await m.texto()).toContain('Falta el permiso');
    rmSync(join(amb.home, 'config.json'));
    expect(await m.texto()).toContain('Falta el permiso');
  });
  it('si la config no se puede leer, no se usa ningún permiso y lo dice; al arreglarla, sigue', async () => {
    permisos('webcampus.leer'); sesion('sesion=A');
    const m = await abrir();
    writeFileSync(join(amb.home, 'config.json'), '{roto');
    expect(await m.texto()).toMatch(/No pude leer tus permisos.*config\.json/);
    expect(m.pedidos).toEqual([]);
    permisos('webcampus.leer');
    expect(await m.texto()).not.toMatch(/permiso/);
  });
});
