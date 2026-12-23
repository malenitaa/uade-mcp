import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Carpeta de datos temporal, llavero en memoria, sin navegador y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-estado-'));
  process.env.UADE_MCP_HOME = home;
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { home, llavero: new Map<string, string>(), lanzar: null as null | ((dir: string, op: { headless: boolean }) => Promise<unknown>) };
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
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: async (dir: string, op: { headless: boolean }) => { if (!amb.lanzar) throw new Error('sin navegador en este test'); return amb.lanzar(dir, op); } } }));

type R = { content: { type: string; text: string }[]; isError?: boolean };
type Elicit = (p: { message: string }) => Promise<{ action: string; content?: { confirmo: boolean } }>;
function servidorFalso(elicitInput: Elicit = async () => ({ action: 'decline' })) {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; }, registerPrompt: () => {}, server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput } };
  return { server: server as never, tools };
}
const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
// La caché toma Date.now al crearse: cada test arranca con los módulos de cero.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.lanzar = null; });

// Página de PIA (exámenes previos) de mentira.
const CLASES: Record<string, string> = { '9.9.201': '1111', '9.9.202': '2222' };
class PaginaPia {
  dir = 'about:blank'; codigo = ''; buscado = ''; carrito: string[] = []; fallaConfirmar = false; dialogo: null | (() => { message(): string; accept(): Promise<void> }) = null;
  oyentes = new Set<(d: unknown) => void>();
  on(_: string, f: never) { this.oyentes.add(f); } off(_: string, f: never) { this.oyentes.delete(f); }
  url() { return this.dir; }
  async goto(u: string) { this.dir = u; this.buscado = ''; }
  async bringToFront() {} async waitForLoadState() {} async waitForTimeout() {}
  async waitForURL() {}
  async content() { return fx('pia-examen/terminos.html').toString('utf8'); }
  getByText() { return { first: () => ({ click: async () => { this.dir = 'https://pia.uade.edu.ar/Pia/InscripcionExamenSeleccionarClase.aspx'; } }) }; }
  locator(sel: string): unknown {
    const p = this;
    if (sel.endsWith('TextBoxCodigo')) return { fill: async (c: string) => { p.codigo = c; } };
    if (sel.endsWith('btnBuscar')) return { click: async () => { p.buscado = p.codigo; } };
    if (sel.endsWith('btnConfirmarCarrito')) return { click: async () => { if (p.fallaConfirmar) throw Object.assign(new Error("locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for locator('#ctl00_ContentPlaceHolder1_btnConfirmarCarrito')\n"), { name: 'TimeoutError' }); p.dir = 'https://pia.uade.edu.ar/Pia/TerminosYCondicionesTexto.aspx'; } };
    if (sel.endsWith(' th')) return { allInnerTexts: async () => ['Sede', 'Clase', 'Vacantes', 'Materia', 'Turno', 'Día', 'Horario', 'Fecha'] };
    if (sel.endsWith(' tr')) {
      const fila = { locator: (s: string) => s === 'td'
        ? { allInnerTexts: async () => ['CENTRO', CLASES[p.buscado]!, '50', `MATERIA ${p.buscado}`, 'NOCHE', 'LUNES', '18:30', '10/11/2031'] }
        : { click: async () => { p.carrito.push(p.buscado); if (p.dialogo) for (const o of p.oyentes) o(p.dialogo()); } } };
      const filas = { locator: (s: string) => fila.locator(s), filter: () => filas, first: () => ({ waitFor: async () => {} }), count: async () => (p.buscado ? 1 : 0), nth: () => fila };
      return filas;
    }
    return { first: () => ({ waitFor: async () => {} }), waitFor: async () => {}, click: async () => {} }; // el resto: la tilde que resuelve el nombre
  }
}
const materia = (codigo: string) => ({ codigo, nombre: `MATERIA ${codigo}`, situacion: 'final_pendiente', fechaRegularizacion: '2030-07-01', vencimientoRegularidad: null });
const wcFalso = {
  historial: async () => ({ materias: Object.keys(CLASES).map(materia) }),
  correlativas: async () => ({ plan: '1', materias: Object.keys(CLASES).map((c) => ({ codigo: c, nombre: `MATERIA ${c}`, anio: null, cuatrimestre: null, anteriores: [] })) }),
  examenesPrevios: async (c: string) => ({ archivo: 'x', filtro: '', examenes: [{ codigo: c, materia: `MATERIA ${c}`, sede: 'CENTRO', fecha: '2031-11-10', hora: '18:30' }] }),
};
const LINK = 'https://pia.uade.edu.ar/Pia/Vistas/Inscripcion/InscripcionAgregar.aspx?param=FICTICIO';
const inscFalso = { ventanas: async () => [{ sede: null, nombre: 'Exámenes previos', tipo: 'examenes', abierta: true, desde: null, hasta: null, link: LINK }] };
async function piaTools(pagina: unknown, elicit: Elicit, permisos: string[] = ['pia.leer', 'pia.carrito']) {
  const { registerPiaTools } = await import('../src/tools/pia.js');
  const s = servidorFalso(elicit);
  registerPiaTools(s.server, new Set(permisos) as never, wcFalso as never, inscFalso as never, {} as never, async () => {}, async () => pagina as never);
  return s.tools;
}

it('la persona tarda 90 s en leer las condiciones y acepta: el examen se agrega', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { ElicitRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
  const { registerPiaTools } = await import('../src/tools/pia.js');
  const server = new McpServer({ name: 'uade-mcp', version: 'test' });
  const p = new PaginaPia();
  registerPiaTools(server, new Set(['pia.leer', 'pia.carrito']) as never, wcFalso as never, inscFalso as never, {} as never, async () => {}, async () => p as never);
  const client = new Client({ name: 't', version: '0' }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, () => new Promise((r) => setTimeout(() => r({ action: 'accept', content: { confirmo: true } }), 90_000)));
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const llamada = client.callTool({ name: 'pia_add_to_cart', arguments: { kind: 'exam', subject: '9.9.201' } }, undefined, { timeout: 600_000 });
  await vi.advanceTimersByTimeAsync(95_000);
  const r = (await llamada) as unknown as R;
  expect({ error: r.isError ? r.content[0]!.text : null, carrito: p.carrito }).toEqual({ error: null, carrito: ['9.9.201'] });
});

it('si la confirmación no llega en 5 minutos, lo dice en castellano y no agrega nada', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { ElicitRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
  const { registerPiaTools } = await import('../src/tools/pia.js');
  const server = new McpServer({ name: 'uade-mcp', version: 'test' });
  const p = new PaginaPia();
  registerPiaTools(server, new Set(['pia.leer', 'pia.carrito']) as never, wcFalso as never, inscFalso as never, {} as never, async () => {}, async () => p as never);
  const client = new Client({ name: 't', version: '0' }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, () => new Promise(() => {}));
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const llamada = client.callTool({ name: 'pia_add_to_cart', arguments: { kind: 'exam', subject: '9.9.201' } }, undefined, { timeout: 900_000 });
  await vi.advanceTimersByTimeAsync(301_000);
  const r = (await llamada) as unknown as R;
  expect(r.isError).toBe(true);
  expect(r.content[0]!.text).toContain('No llegó tu confirmación en 5 minutos');
  expect(p.carrito).toEqual([]);
});

it('si el cliente corta la llamada antes (su tope son 60 s), un "sí" que llega después no agrega nada', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { ElicitRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
  const { registerPiaTools } = await import('../src/tools/pia.js');
  const server = new McpServer({ name: 'uade-mcp', version: 'test' });
  const p = new PaginaPia();
  registerPiaTools(server, new Set(['pia.leer', 'pia.carrito']) as never, wcFalso as never, inscFalso as never, {} as never, async () => {}, async () => p as never);
  const client = new Client({ name: 't', version: '0' }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, () => new Promise((r) => setTimeout(() => r({ action: 'accept', content: { confirmo: true } }), 90_000)));
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const llamada = client.callTool({ name: 'pia_add_to_cart', arguments: { kind: 'exam', subject: '9.9.201' } }).catch((e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(95_000);
  expect(await llamada).toContain('timed out');
  await vi.advanceTimersByTimeAsync(5_000);
  expect(p.carrito).toEqual([]);
  // Y la ventana quedó libre para volver a pedirlo.
  const otra = client.callTool({ name: 'pia_add_to_cart', arguments: { kind: 'exam', subject: '9.9.201' } }, undefined, { timeout: 600_000 });
  await vi.advanceTimersByTimeAsync(95_000);
  expect(((await otra) as unknown as R).isError).toBeFalsy();
  expect(p.carrito).toEqual(['9.9.201']);
});
