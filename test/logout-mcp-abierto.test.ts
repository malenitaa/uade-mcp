import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Carpeta de datos temporal, llavero en memoria, sin navegador y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-estado-'));
  process.env.UADE_MCP_HOME = home;
  process.env.UADE_MCP_BROWSER = process.execPath; // existe, pero nunca se ejecuta: playwright está simulado
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { home, llavero: new Map<string, string>(), lanzar: null as null | ((dir: string, op: { headless: boolean }) => Promise<unknown>), llaveroFalla: null as Error | null };
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { return amb.llavero.get(this.k) ?? null; }
    setPassword(v: string) { amb.llavero.set(this.k, v); }
    deletePassword() { if (amb.llaveroFalla) throw amb.llaveroFalla; return amb.llavero.delete(this.k); }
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
const sesion = (cuenta: string, cookie: string) => amb.llavero.set(`uade-mcp/${cuenta}`, JSON.stringify({ cookie, savedAt: '2030-01-01T00:00:00.000Z' }));
const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
void [existsSync, mkdirSync, mkdtempSync, writeFileSync, tmpdir, join, servidorFalso, sesion, fx, describe];
// La caché toma Date.now al crearse: cada test arranca con los módulos de cero.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.lanzar = null; amb.llaveroFalla = null; });

// logout corre en OTRO proceso (la terminal) mientras el servidor MCP sigue abierto en el cliente.
async function logoutEnOtroProceso() {
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await (await import('../src/cli/index.js')).runCli(['logout']);
}
const pedidos: string[] = [];
function uade() {
  vi.stubGlobal('fetch', async (u: URL, init: RequestInit) => {
    const cookie = new Headers(init.headers).get('cookie') ?? '';
    pedidos.push(`${cookie} ${u.pathname}`);
    if (/Plan_Acedemico/i.test(u.pathname)) {
      const de = init.method === 'POST' ? 'webcampus/historial.html' : 'webcampus/planes.html';
      return new Response(fx(de).toString('utf8').replaceAll('LIC. DE PRUEBA', cookie.includes('persona=B') ? 'CARRERA DE B' : 'CARRERA DE A'));
    }
    if (/HomeWC/i.test(u.pathname)) return new Response(fx('webcampus/homewc.html'));
    return new Response('no', { status: 404 });
  });
}
async function arrancar() {
  vi.resetModules();
  const s = servidorFalso();
  (await import('../src/tools/webcampus.js')).registerWebCampusTools(s.server, new Set(['webcampus.leer']) as never);
  return s.tools;
}
describe('logout con el MCP abierto', () => {
  it('después de logout, sin sesión, el servidor ya no entrega el historial de quien se fue', async () => {
    uade(); sesion('webcampus', 'persona=A');
    const tools = await arrancar();
    expect((await tools.webcampus_transcript!({ detail: false })).content[0]!.text).toContain('CARRERA DE A');
    await logoutEnOtroProceso();
    expect(amb.llavero.size).toBe(0);
    expect(existsSync(join(amb.home, 'cache.enc'))).toBe(false);
    const r = await tools.webcampus_transcript!({ detail: false });
    expect(r.content[0]!.text).not.toContain('CARRERA DE A');
  });
  it('si después entra otra persona, recibe SUS datos y no los de la anterior', async () => {
    uade(); sesion('webcampus', 'persona=A');
    const tools = await arrancar();
    await tools.webcampus_transcript!({ detail: false });
    await logoutEnOtroProceso();
    sesion('webcampus', 'persona=B');
    const r = await tools.webcampus_transcript!({ detail: false });
    expect(r.content[0]!.text).toContain('CARRERA DE B');
  });
  it('lo de la persona que se fue no vuelve al disco', async () => {
    uade(); sesion('webcampus', 'persona=A');
    const tools = await arrancar();
    await tools.webcampus_transcript!({ detail: false });
    await logoutEnOtroProceso();
    sesion('webcampus', 'persona=B');
    await tools.webcampus_terms!({}); // B pide otra cosa: se reescribe la copia local
    vi.resetModules();
    const { Cache } = await import('../src/cache/cache.js');
    const enDisco = await new Cache().get('historial:', 1e12, async () => 'nada guardado');
    expect(JSON.stringify(enDisco.value)).not.toContain('CARRERA DE A');
  });
});
