// #155: Calendario, Secciones y el mapa del sitio público tenían una segunda copia, en memoria, que
// uade_refresh no conocía: se "refrescaba" y volvía el texto viejo con la hora de ahora.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Carpeta de datos temporal, llavero en memoria y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-refresh-'));
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { llavero: new Map<string, string>() };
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

type R = { content: { type: string; text: string }[]; isError?: boolean };
function servidorFalso() {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } };
  return { server: server as never, tools };
}
const PERMISOS = new Set(['webcampus.leer']) as never;
// La copia local toma Date.now al crearse: cada test arranca con los módulos de cero y su propia copia.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.llavero.clear(); });
const reloj = (min: number) => vi.setSystemTime(new Date(Date.parse('2030-03-01T10:00:00Z') + min * 60_000));
const empezar = () => { vi.useFakeTimers({ toFake: ['Date'] }); reloj(0); };
const texto = (r: R) => r.content[0]!.text;

// Una sección cuyo texto se puede cambiar, que cuenta los pedidos.
async function wifi() {
  const estado = { texto: 'CLAVE WIFI VIEJA', pedidos: 0 };
  const cliente = { get: async () => { estado.pedidos++; const h = `<div id="ctl00_ContentPlaceHolderMain_x">${estado.texto}</div>`; return { html: h, bytes: new TextEncoder().encode(h), url: new URL('https://www.webcampus.uade.edu.ar/MiContenido/Wifi.aspx') }; } };
  const { Secciones } = await import('../src/sources/webcampus/secciones.js');
  const { server, tools } = servidorFalso();
  (await import('../src/tools/secciones.js')).registerSeccionesTools(server, PERMISOS, new Secciones(cliente as never, {} as never), {} as never);
  (await import('../src/tools/cache.js')).registerCacheTools(server, PERMISOS);
  return { estado, tools };
}

// El sitio público con un mapa de una sola página, que cuenta cuántas veces se pide el mapa.
async function sitio() {
  const estado = { mapas: 0 };
  vi.stubGlobal('fetch', async (u: URL) => {
    if (String(u).endsWith('/sitemap.xml')) { estado.mapas++; return new Response('<urlset><url><loc>https://www.uade.edu.ar/becas/cronograma-de-becas/</loc></url></urlset>'); }
    return new Response('<html><body><main><h1>Cronograma</h1><p>Renovación</p></main></body></html>', { headers: { 'content-type': 'text/html' } });
  });
  const { server, tools } = servidorFalso();
  (await import('../src/tools/sitio.js')).registerSitioTools(server, PERMISOS);
  (await import('../src/tools/cache.js')).registerCacheTools(server, PERMISOS);
  return { estado, tools };
}

describe('uade_refresh alcanza a todo lo que se guarda', () => {
  it('refrescar y volver a preguntar lee la sección nueva, y "actualizado" es la hora de esa lectura', async () => {
    empezar();
    const { estado, tools } = await wifi();
    await tools.webcampus_section!({ section: 'wifi' });
    estado.texto = 'CLAVE WIFI NUEVA'; reloj(30);
    expect(texto(await tools.uade_refresh!({ topic: 'seccion' }))).toContain('La próxima consulta los lee de UADE');
    const r = JSON.parse(texto(await tools.webcampus_section!({ section: 'wifi' })));
    expect({ pedidos: estado.pedidos, texto: r.texto, actualizado: r.actualizado }).toEqual({ pedidos: 2, texto: 'CLAVE WIFI NUEVA', actualizado: '2030-03-01T10:30:00.000Z' });
  });

  it('un PDF del calendario que falló se vuelve a pedir a los 11 minutos (#78)', async () => {
    empezar();
    let caido = true;
    vi.stubGlobal('fetch', async () => new Response('caído', { status: 503 }));
    const pdf = new Uint8Array(readFileSync(new URL('./fixtures/calendario/cronos_inscrip_previos.pdf', import.meta.url)));
    const cliente = { get: async () => ({ html: '', url: new URL('https://dre.uade.edu.ar/calendario/x.pdf'), bytes: caido ? new Uint8Array([1, 2, 3]) : pdf }) };
    const { Calendario } = await import('../src/sources/calendario/index.js');
    const { server, tools } = servidorFalso();
    (await import('../src/tools/calendario.js')).registerCalendarioTools(server, PERMISOS, new Calendario(cliente as never));
    expect(texto(await tools.uade_academic_calendar!({ topic: 'calendario' }))).toContain('no se pudo leer');
    caido = false; reloj(11);
    expect(texto(await tools.uade_academic_calendar!({ topic: 'calendario' }))).not.toContain('no se pudo leer');
  });

  it('después de uade_refresh con topic todo, uade_website vuelve a pedir el mapa del sitio', async () => {
    empezar();
    const { estado, tools } = await sitio();
    expect(texto(await tools.uade_website!({ query: 'cronograma becas' }))).toContain('Renovación');
    reloj(30);
    await tools.uade_refresh!({ topic: 'todo' });
    await tools.uade_website!({ query: 'cronograma becas' });
    expect(estado.mapas).toBe(2);
  });
});

describe('uade_refresh con UADE caída (#154)', () => {
  it('la consulta siguiente contesta con lo que había, y el mensaje de uade_refresh ya lo dice', async () => {
    empezar();
    amb.llavero.set('uade-mcp/webcampus', JSON.stringify({ cookie: 'a=1', savedAt: '2030-01-01T00:00:00.000Z' }));
    let caida = false;
    vi.stubGlobal('fetch', async () => (caida ? new Response('x', { status: 503 }) : new Response(readFileSync(new URL('./fixtures/webcampus/homewc.html', import.meta.url)))));
    const { server, tools } = servidorFalso();
    (await import('../src/tools/webcampus.js')).registerWebCampusTools(server, PERMISOS);
    (await import('../src/tools/cache.js')).registerCacheTools(server, PERMISOS);
    await tools.webcampus_terms!({});
    caida = true; reloj(1);
    const aviso = texto(await tools.uade_refresh!({ topic: 'todo' }));
    expect(aviso).toContain('si UADE no contesta, sigue lo que había, con su fecha');
    expect(aviso).not.toMatch(/descart|borr/i);
    const r = await tools.webcampus_terms!({});
    expect(r.isError, texto(r)).toBeFalsy();
    expect(texto(r)).toContain('2030-03-01T10:00:00.000Z (copia guardada');
  });
});

describe('sin refrescar no se pide de más', () => {
  it('dos consultas seguidas de la misma sección hacen un solo pedido', async () => {
    empezar();
    const { estado, tools } = await wifi();
    await tools.webcampus_section!({ section: 'wifi' });
    reloj(5);
    expect(texto(await tools.webcampus_section!({ section: 'wifi' }))).toContain('CLAVE WIFI VIEJA');
    expect(estado.pedidos).toBe(1);
  });

  it('dos búsquedas seguidas en el sitio público piden el mapa una sola vez', async () => {
    empezar();
    const { estado, tools } = await sitio();
    await tools.uade_website!({ query: 'cronograma becas' });
    reloj(5);
    await tools.uade_website!({ query: 'becas' });
    expect(estado.mapas).toBe(1);
  });
});
