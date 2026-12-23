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
  const server = { registerTool: (n: string, _c: unknown, cb: (a: Record<string, unknown>, extra: { signal: AbortSignal }) => Promise<R>) => { tools[n] = (a) => cb(a, { signal: new AbortController().signal }); }, registerPrompt: () => {}, server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput } };
  return { server: server as never, tools };
}
const sesion = (cuenta: string, cookie: string) => amb.llavero.set(`uade-mcp/${cuenta}`, JSON.stringify({ cookie, savedAt: '2030-01-01T00:00:00.000Z' }));
const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
void [existsSync, mkdirSync, mkdtempSync, writeFileSync, tmpdir, join, servidorFalso, sesion, fx, describe];
// La caché toma Date.now al crearse: cada test arranca con los módulos de cero.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.lanzar = null; amb.llaveroFalla = null; });

// Página de PIA (exámenes previos) de mentira: una sola ventana, con la grilla de la última materia buscada.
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
  buscar(codigo: string) { this.codigo = codigo; this.buscado = codigo; } // lo mismo que hace la persona a mano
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
const LINK = 'https://pia.uade.edu.ar/Pia/Vistas/Inscripcion/InscripcionAgregar.aspx?param=FIRMADO-LEGAJO-FICTICIO';
const inscFalso = { ventanas: async () => [{ sede: null, nombre: 'Exámenes previos', tipo: 'examenes', abierta: true, desde: null, hasta: null, link: LINK }] };
async function piaTools(pagina: unknown, elicit: Elicit, permisos: string[] = ['pia.leer', 'pia.carrito']) {
  const { registerPiaTools } = await import('../src/tools/pia.js');
  const s = servidorFalso(elicit);
  registerPiaTools(s.server, new Set(permisos) as never, wcFalso as never, inscFalso as never, {} as never, async () => {}, async () => pagina as never);
  return s.tools;
}

const uno = { kind: 'exam', subject: '9.9.201' }, otro = { kind: 'exam', subject: '9.9.202' };
describe('al carrito va solo lo que la persona confirmó', () => {
  it('dos pedidos a la vez: el segundo avisa que la ventana está en uso y no toca nada; aceptar el primero agrega solo el primero', async () => {
    const p = new PaginaPia();
    const dialogos: { message: string; contestar: (ok: boolean) => void }[] = [];
    const tools = await piaTools(p, (q) => new Promise((res) => dialogos.push({ message: q.message, contestar: (ok) => res({ action: ok ? 'accept' : 'decline', content: { confirmo: ok } }) })));
    const a = tools.pia_add_to_cart!(uno);
    await vi.waitFor(() => expect(dialogos).toHaveLength(1));
    const b = await tools.pia_add_to_cart!(otro);
    expect(b.isError).toBe(true);
    expect(b.content[0]!.text).toContain('otra operación en curso');
    expect(dialogos).toHaveLength(1);
    dialogos[0]!.contestar(true);
    await a;
    expect(p.carrito).toEqual(['9.9.201']);
    // Terminada la primera, la ventana vuelve a estar libre.
    const c = tools.pia_add_to_cart!(otro);
    await vi.waitFor(() => expect(dialogos).toHaveLength(2));
    dialogos[1]!.contestar(false);
    expect((await c).content[0]!.text).toContain('No confirmaste');
    expect(p.carrito).toEqual(['9.9.201']);
  });
  it('la persona busca otra materia en la ventana mientras el diálogo está abierto: no se agrega esa otra', async () => {
    const p = new PaginaPia();
    let mensaje = '';
    const tools = await piaTools(p, async (q) => { mensaje = q.message; p.buscar('9.9.202'); return { action: 'accept', content: { confirmo: true } }; });
    const r = await tools.pia_add_to_cart!(uno);
    expect(mensaje).toContain('clase 1111');
    expect(p.carrito).toEqual([]);
    expect(r.content[0]!.text).toContain('La pantalla de PIA cambió mientras confirmabas');
  });
});
