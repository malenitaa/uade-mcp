import { afterEach, describe, expect, it, vi } from 'vitest';
import { buscarEnSitemap, pathDelSitio, Sitio, textoSitio } from '../src/sources/sitio/index.js';
import { assertAllowed, PolicyError } from '../src/net/policy.js';

const SITEMAP = `<?xml version="1.0"?><urlset>
<url><loc>https://www.uade.edu.ar/informacion-para/ingresantes/becas/</loc></url>
<url><loc>https://www.uade.edu.ar/informacion-para/ingresantes/becas/cronograma-de-becas/</loc></url>
<url><loc>https://www.uade.edu.ar/informacion-para/ingresantes/reinscripciones/</loc></url>
<url><loc>https://www.uade.edu.ar/agenda/becas-charla-informativa-10-12/</loc></url>
<url><loc>https://www.uade.edu.ar/facultad-de-ingenieria-y-ciencias-exactas/ingenieria-en-informatica/</loc></url>
<url><loc>https://otro-sitio.example/becas/</loc></url>
</urlset>`;

const PAGINA = `<html><head><title>Cronograma | Becas | UADE | Universidad Argentina de la Empresa</title></head><body>
<header>Menú Carreras Posgrados</header><nav>Inicio</nav>
<main><h1>Cronograma</h1><p>Renovación 2027: 2° año del 02/11/2026 al 13/11/2026.</p>
<a href="/media/abc/guia-becas.pdf">Guía</a><a href="https://dre.uade.edu.ar/guiabecas2027.pdf">Guía en dre</a>
<a href="https://evil.example/x.pdf">otro</a><a href="/media/abc/formulario.docx">Formulario</a><script>x()</script></main>
<footer>Seguinos</footer></body></html>`;

describe('sitio oficial: búsqueda en el sitemap', () => {
  it('encuentra páginas por las palabras de la dirección, sin tildes, y deja la agenda al final', () => {
    const r = buscarEnSitemap(SITEMAP, 'cronograma de becas');
    expect(r[0]).toEqual({ pagina: '/informacion-para/ingresantes/becas/cronograma-de-becas/', titulo: 'cronograma de becas' });
    expect(r.map((x: { pagina: string }) => x.pagina)).toEqual([
      '/informacion-para/ingresantes/becas/cronograma-de-becas/',
      '/informacion-para/ingresantes/becas/',
      '/agenda/becas-charla-informativa-10-12/',
    ]);
    expect(buscarEnSitemap(SITEMAP, 'ingeniería informática')[0]!.pagina).toBe('/facultad-de-ingenieria-y-ciencias-exactas/ingenieria-en-informatica/');
  });

  it('no devuelve direcciones de otros sitios aunque estén en el sitemap', () => {
    expect(buscarEnSitemap(SITEMAP, 'becas').every((x: { pagina: string }) => x.pagina.startsWith('/'))).toBe(true);
    expect(JSON.stringify(buscarEnSitemap(SITEMAP, 'becas'))).not.toContain('example');
  });
});

describe('sitio oficial: una página', () => {
  it('toma el contenido principal sin menú ni pie, y los PDFs propios o de dre', () => {
    const p = textoSitio(PAGINA, '/informacion-para/ingresantes/becas/cronograma-de-becas/');
    expect(p.titulo).toBe('Cronograma');
    expect(p.texto).toBe('Cronograma Renovación 2027: 2° año del 02/11/2026 al 13/11/2026. Guía Guía en dre otro Formulario');
    expect(p.documentos).toEqual(['https://www.uade.edu.ar/media/abc/guia-becas.pdf', 'https://dre.uade.edu.ar/guiabecas2027.pdf']);
  });

  it('acepta una dirección del sitio o una URL completa de www.uade.edu.ar, y nada más', () => {
    expect(pathDelSitio('/uade-faqs/')).toBe('/uade-faqs/');
    expect(pathDelSitio('https://www.uade.edu.ar/uade-faqs/?a=1')).toBe('/uade-faqs/?a=1');
    expect(() => pathDelSitio('https://evil.example/uade-faqs/')).toThrow('www.uade.edu.ar');
    expect(() => pathDelSitio('//evil.example/x')).toThrow('www.uade.edu.ar');
    expect(() => pathDelSitio('uade-faqs')).toThrow('www.uade.edu.ar');
  });
});

describe('sitio oficial: red', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pide sin cookies y sigue solo los PDFs del sitio o de dre', async () => {
    const { pdfMinimo } = await import('./pdf-minimo.js');
    const calls: { url: string; cookie: string | null }[] = [];
    vi.stubGlobal('fetch', async (input: URL, init: RequestInit) => {
      calls.push({ url: String(input), cookie: new Headers(init.headers).get('cookie') });
      return /\.pdf$/.test(new URL(input).pathname)
        ? new Response(pdfMinimo('0 0 0 rg 20 20 160 40 re f'), { headers: { 'content-type': 'application/pdf' } })
        : new Response(PAGINA, { headers: { 'content-type': 'text/html' } });
    });
    const p = await new Sitio().pagina('/informacion-para/ingresantes/becas/cronograma-de-becas/');
    expect(calls.map((c) => c.url)).toEqual([
      'https://www.uade.edu.ar/informacion-para/ingresantes/becas/cronograma-de-becas/',
      'https://www.uade.edu.ar/media/abc/guia-becas.pdf',
      'https://dre.uade.edu.ar/guiabecas2027.pdf',
    ]);
    expect(calls.every((c) => c.cookie === null)).toBe(true);
    expect(p.texto).toContain('[Documento: guia-becas.pdf]');
    expect(p.imagenes).toHaveLength(2);
  });

  // Red simulada: `redirige` dice a dónde manda cada dirección; el resto contesta una página o un PDF.
  const red = async (redirige: Record<string, string>, html = PAGINA) => {
    const { pdfMinimo } = await import('./pdf-minimo.js');
    const pedidos: string[] = [];
    vi.stubGlobal('fetch', async (input: URL) => {
      const url = String(input);
      pedidos.push(url);
      if (redirige[url]) return new Response(null, { status: 302, headers: { location: redirige[url]! } });
      return /\.pdf$/.test(new URL(url).pathname)
        ? new Response(pdfMinimo('BT /F1 12 Tf 20 100 Td (TEXTO DEL PDF) Tj ET'), { headers: { 'content-type': 'application/pdf' } })
        : new Response(html.replace('Renovación 2027', new URL(url).host === 'www.uade.edu.ar' ? 'Renovación 2027' : 'TEXTO DE OTRO HOST'), { headers: { 'content-type': 'text/html' } });
    });
    return pedidos;
  };
  const SIN_PDFS = PAGINA.replace(/<a [^>]*>[^<]*<\/a>/g, '');

  it('una página que redirige a otro host de los que el MCP lee: error con la dirección final, y su contenido no sale', async () => {
    await red({ 'https://www.uade.edu.ar/becas/': 'https://www.webcampus.uade.edu.ar/Becas.aspx' }, SIN_PDFS);
    const error = await new Sitio().pagina('/becas/').catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('https://www.webcampus.uade.edu.ar/Becas.aspx');
    expect((error as Error).message).not.toContain('TEXTO DE OTRO HOST');
  });

  it('una redirección dentro del sitio se sigue leyendo', async () => {
    const pedidos = await red({ 'https://www.uade.edu.ar/becas/': '/informacion-para/ingresantes/becas/' }, SIN_PDFS);
    const p = await new Sitio().pagina('/becas/');
    expect(pedidos).toEqual(['https://www.uade.edu.ar/becas/', 'https://www.uade.edu.ar/informacion-para/ingresantes/becas/']);
    expect(p.url).toBe('https://www.uade.edu.ar/informacion-para/ingresantes/becas/');
    expect(p.texto).toContain('Renovación 2027');
  });

  it('un PDF que redirige a otro host no se lee: queda su link; uno que redirige dentro del sitio o a dre, sí', async () => {
    await red({
      'https://www.uade.edu.ar/media/abc/guia-becas.pdf': 'https://www.webcampus.uade.edu.ar/otro.pdf',
      'https://dre.uade.edu.ar/guiabecas2027.pdf': 'https://www.uade.edu.ar/media/def/guia-nueva.pdf',
    });
    const p = await new Sitio().pagina('/becas/');
    expect(p.texto).toContain('[Documento: guia-becas.pdf] (no se pudo leer: https://www.uade.edu.ar/media/abc/guia-becas.pdf)');
    expect(p.texto).toContain('[Documento: guiabecas2027.pdf] TEXTO DEL PDF');
    expect(p.texto.match(/TEXTO DEL PDF/g)).toHaveLength(1);
  });

  it('la política deja leer www.uade.edu.ar pero no sus páginas de pagos', () => {
    expect(assertAllowed('https://www.uade.edu.ar/uade-faqs/').host).toBe('www.uade.edu.ar');
    expect(() => assertAllowed('https://www.uade.edu.ar/informacion-para/ingresantes/modalidades-de-pago/')).toThrow(PolicyError);
  });
});
