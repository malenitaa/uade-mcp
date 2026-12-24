// #121: una lectura que falló una vez (sesión vencida, 503, un PDF que no bajó) no queda guardada
// en la copia local por el plazo de una respuesta buena.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Carpeta de datos temporal, llavero en memoria y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-falla-'));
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
const PDF = () => new Uint8Array(readFileSync(new URL('./fixtures/calendario/cronos_inscrip_previos.pdf', import.meta.url)));
// La copia local toma Date.now al crearse: cada test arranca con los módulos de cero y su propia copia.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.llavero.clear(); });
const reloj = (min: number) => vi.setSystemTime(new Date(Date.parse('2030-03-01T10:00:00Z') + min * 60_000));
const empezar = () => { vi.useFakeTimers({ toFake: ['Date'] }); reloj(0); };
const texto = (r: R) => r.content[0]!.text;

describe('una lectura que falló no queda guardada como si fuera la respuesta', () => {
  it('link de un banner con SharePoint vencido: después de iniciar sesión, el mismo link se lee', async () => {
    empezar();
    let vencida = true, pedidos = 0;
    const { SessionExpiredError } = await import('../src/net/session.js');
    const sp = { descargarCompartido: async () => { pedidos++; if (vencida) throw new SessionExpiredError('SharePoint de UADE'); return { nombre: 'becas.txt', bytes: new TextEncoder().encode('ya se lee') }; } };
    const { server, tools } = servidorFalso();
    (await import('../src/tools/novedades.js')).registerNovedadesTools(server, PERMISOS, {} as never, sp as never);
    const link = 'https://uadeeduar.sharepoint.com/:b:/s/Sitio/abc';
    expect(texto(await tools.webcampus_news!({ link }))).toContain('uade_login');
    vencida = false; reloj(30); // la persona inició sesión y vuelve a preguntar
    const r = texto(await tools.webcampus_news!({ link }));
    expect(pedidos).toBe(2);
    expect(r).not.toContain('No hay sesión de SharePoint');
    expect(r).toContain('ya se lee');
  });

  it('link a una página de dre que contestó 503 una vez: a la media hora se vuelve a pedir', async () => {
    empezar();
    let pedidos = 0;
    vi.stubGlobal('fetch', async () => (++pedidos === 1 ? new Response('caído', { status: 503 }) : new Response('<html><body>contenido</body></html>', { headers: { 'content-type': 'text/html' } })));
    const { server, tools } = servidorFalso();
    (await import('../src/tools/novedades.js')).registerNovedadesTools(server, PERMISOS, {} as never, {} as never);
    const link = 'https://dre.uade.edu.ar/aviso.html';
    expect(texto(await tools.webcampus_news!({ link }))).toContain('503');
    reloj(30);
    const r = texto(await tools.webcampus_news!({ link }));
    expect(r).not.toContain('503');
    expect(r).toContain('contenido');
  });

  it('adjunto de una novedad que no se pudo bajar una vez: a la media hora se vuelve a pedir', async () => {
    empezar();
    let caido = true;
    const wc = {
      novedad: async () => ({ id: '7', titulo: 'Previos', texto: 'Cronograma adjunto', adjuntos: ['/DocsDownload/cronograma.txt'] }),
      archivo: async () => { if (caido) throw new Error('WebCampus respondió 503'); return { nombre: 'cronograma.txt', bytes: new TextEncoder().encode('lunes 10') }; },
    };
    const { server, tools } = servidorFalso();
    (await import('../src/tools/novedades.js')).registerNovedadesTools(server, PERMISOS, wc as never, {} as never);
    expect(texto(await tools.webcampus_news!({ newsId: '7' }))).toContain('WebCampus respondió 503');
    caido = false; reloj(30);
    const r = texto(await tools.webcampus_news!({ newsId: '7' }));
    expect(r).not.toContain('WebCampus respondió 503');
    expect(r).toContain('lunes 10');
  });

  it('guía de una sección que no se pudo bajar una vez: al día siguiente se vuelve a pedir', async () => {
    empezar();
    let caida = true;
    const pagina = '<div id="ctl00_ContentPlaceHolderMain_x">Becas <a href="/Docs/guia.pdf">guía</a></div>';
    const cliente = { get: async (p: string) => { if (p.startsWith('/Docs/')) { if (caida) throw new Error('WebCampus respondió 503'); return { bytes: PDF() }; } return { html: pagina, bytes: new TextEncoder().encode(pagina), url: new URL('https://www.webcampus.uade.edu.ar/x') }; } };
    const { Secciones } = await import('../src/sources/webcampus/secciones.js');
    const { server, tools } = servidorFalso();
    (await import('../src/tools/secciones.js')).registerSeccionesTools(server, PERMISOS, new Secciones(cliente as never, {} as never), {} as never);
    expect(texto(await tools.webcampus_section!({ section: 'becas' }))).toContain('(no se pudo leer)');
    caida = false; reloj(24 * 60);
    expect(texto(await tools.webcampus_section!({ section: 'becas' }))).not.toContain('(no se pudo leer)');
  });

  it('documento enlazado por una página del sitio público que no bajó una vez: a la media hora se vuelve a pedir', async () => {
    empezar();
    let caido = true;
    const html = '<html><body><main><h1>Becas</h1><a href="/media/guia.pdf">Guía</a></main></body></html>';
    vi.stubGlobal('fetch', async (u: URL) => {
      if (!String(u).endsWith('.pdf')) return new Response(html, { headers: { 'content-type': 'text/html' } });
      if (caido) throw new Error('sin red');
      return new Response(PDF());
    });
    const { server, tools } = servidorFalso();
    (await import('../src/tools/sitio.js')).registerSitioTools(server, PERMISOS);
    expect(texto(await tools.uade_website!({ page: '/becas/' }))).toContain('(no se pudo leer');
    caido = false; reloj(30);
    expect(texto(await tools.uade_website!({ page: '/becas/' }))).not.toContain('(no se pudo leer');
  });

  it('mail: si la lista de docentes falló una vez, una hora después el docente no figura como ajeno', async () => {
    empezar();
    let caida = true;
    const wc = { cursada: async () => ({ aulas: [{ idAula: '1' }] }), docentes: async () => { if (caida) throw new Error('WebCampus respondió 500'); return [{ email: 'profe@uade.edu.ar' }]; } };
    const { server, tools } = servidorFalso();
    (await import('../src/tools/mail.js')).registerMailTools(server, PERMISOS, async () => {}, async () => {}, wc as never);
    const args = { to: ['profe@uade.edu.ar'], subject: 'x', body: 'y', open: false };
    expect(texto(await tools.email_compose_draft!(args))).toContain('no es del equipo docente');
    caida = false; reloj(60);
    expect(texto(await tools.email_compose_draft!(args))).not.toContain('no es del equipo docente');
  });
});

describe('lo que salió bien conserva su plazo', () => {
  it('un link que se leyó sin fallas no se vuelve a pedir a la hora', async () => {
    empezar();
    let pedidos = 0;
    vi.stubGlobal('fetch', async () => { pedidos++; return new Response('<html><body>contenido</body></html>', { headers: { 'content-type': 'text/html' } }); });
    const { server, tools } = servidorFalso();
    (await import('../src/tools/novedades.js')).registerNovedadesTools(server, PERMISOS, {} as never, {} as never);
    const link = 'https://dre.uade.edu.ar/aviso.html';
    await tools.webcampus_news!({ link });
    reloj(60);
    expect(texto(await tools.webcampus_news!({ link }))).toContain('contenido');
    expect(pedidos).toBe(1);
  });

  it('la nota "sitio fuera del MCP" no es una falla: tampoco se vuelve a pedir a la hora', async () => {
    empezar();
    let pedidos = 0;
    vi.stubGlobal('fetch', async () => { pedidos++; return new Response(null, { status: 302, headers: { location: 'https://forms.example.com/inscripcion' } }); });
    const { server, tools } = servidorFalso();
    (await import('../src/tools/novedades.js')).registerNovedadesTools(server, PERMISOS, {} as never, {} as never);
    const link = 'https://comunicacion.short.gy/abc';
    expect(texto(await tools.webcampus_news!({ link }))).toContain('fuera del MCP');
    reloj(60);
    expect(texto(await tools.webcampus_news!({ link }))).toContain('fuera del MCP');
    expect(pedidos).toBe(1);
  });

  it('una sección con sus guías leídas no se vuelve a pedir al día siguiente', async () => {
    empezar();
    let pedidos = 0;
    const pagina = '<div id="ctl00_ContentPlaceHolderMain_x">Becas <a href="/Docs/guia.pdf">guía</a></div>';
    const cliente = { get: async (p: string) => { pedidos++; return p.startsWith('/Docs/') ? { bytes: PDF() } : { html: pagina, bytes: new TextEncoder().encode(pagina), url: new URL('https://www.webcampus.uade.edu.ar/x') }; } };
    const { Secciones } = await import('../src/sources/webcampus/secciones.js');
    const { server, tools } = servidorFalso();
    (await import('../src/tools/secciones.js')).registerSeccionesTools(server, PERMISOS, new Secciones(cliente as never, {} as never), {} as never);
    await tools.webcampus_section!({ section: 'becas' });
    reloj(24 * 60);
    await tools.webcampus_section!({ section: 'becas' });
    expect(pedidos).toBe(2); // la página y su guía, una sola vez
  });
});
