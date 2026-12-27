// Sitio oficial de UADE (www.uade.edu.ar): público, sin sesión. Tiene cosas que no están en WebCampus
// (cronograma de becas, reinscripciones, preguntas frecuentes, pasantías, búsquedas laborales, convenios
// de intercambio, cronograma del SIA). Se pide siempre sin cookies y solo por GET (safeFetch); la lista
// negra del MCP sigue valiendo (por ejemplo, las páginas de pagos). Para encontrar una página se busca en
// las direcciones del sitemap (la tool lo guarda un día en la copia local).
//
// UADE no siempre publica lo mismo acá y en WebCampus: si no coinciden, vale WebCampus (ver la tool).
import * as cheerio from 'cheerio';
import { safeFetch } from '../../net/http.js';
import { leerPdf } from '../calendario/index.js';
import { textoOImagenes } from '../docs/legible.js';
import { ErrorDeUso } from '../../error-de-uso.js';

export const SITIO = 'https://www.uade.edu.ar';
const MAX_DOCUMENTOS = 3;
const MAX_RESULTADOS = 8;
const PDF_PERMITIDO = /^https:\/\/(www\.uade\.edu\.ar|(www\.)?dre\.uade\.edu\.ar)\/.+\.pdf$/i;
// Dónde puede terminar un PDF después de sus redirecciones: los mismos hosts que PDF_PERMITIDO.
const ORIGEN_PDF = /^https:\/\/(www\.uade\.edu\.ar|(www\.)?dre\.uade\.edu\.ar)$/i;

const sinTildes = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const limpio = (s: string): string => s.replace(/\s+/g, ' ').trim();

// Una dirección del sitio ("/uade-faqs/") o una URL completa de www.uade.edu.ar; nada de otros sitios.
export function pathDelSitio(entrada: string): string {
  if (!entrada.startsWith('/') || entrada.startsWith('//')) {
    let u: URL;
    try { u = new URL(entrada); } catch { throw new ErrorDeUso('Pasá una dirección de www.uade.edu.ar (por ejemplo /uade-faqs/) o una URL de ese sitio.'); }
    if (u.origin !== SITIO) throw new ErrorDeUso('Esta tool solo lee www.uade.edu.ar.');
    return u.pathname + u.search;
  }
  const u = new URL(entrada, SITIO);
  if (u.origin !== SITIO) throw new ErrorDeUso('Esta tool solo lee www.uade.edu.ar.');
  return u.pathname + u.search;
}

export interface Resultado {
  pagina: string; // path en el sitio
  titulo: string; // armado con la última parte de la dirección
}

// Las páginas cuya dirección tiene las palabras buscadas. La agenda (miles de eventos) va al final.
export function buscarEnSitemap(xml: string, consulta: string): Resultado[] {
  const palabras = sinTildes(consulta).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !['del', 'las', 'los', 'para', 'con', 'que'].includes(p));
  if (!palabras.length) return [];
  const candidatos: { pagina: string; puntos: number }[] = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    let u: URL;
    try { u = new URL(m[1]!); } catch { continue; }
    if (u.origin !== SITIO) continue;
    const dir = sinTildes(decodeURIComponent(u.pathname));
    const encontradas = palabras.filter((p) => dir.includes(p)).length;
    if (!encontradas) continue;
    // Coincidencias en la última parte de la dirección pesan más que en las carpetas de arriba.
    const ultima = dir.split('/').filter(Boolean).pop() ?? '';
    const puntos = encontradas * 10 + palabras.filter((p) => ultima.includes(p)).length * 5 - (dir.startsWith('/agenda/') ? 100 : 0);
    candidatos.push({ pagina: u.pathname, puntos });
  }
  return candidatos
    .sort((a, b) => b.puntos - a.puntos || a.pagina.length - b.pagina.length)
    .slice(0, MAX_RESULTADOS)
    .map(({ pagina }) => ({ pagina, titulo: decodeURIComponent(pagina.split('/').filter(Boolean).pop() ?? 'inicio').replace(/-/g, ' ') }));
}

export interface PaginaSitio {
  pagina: string;
  url: string;
  titulo: string;
  texto: string;
  documentos: string[]; // PDFs enlazados del sitio o de dre.uade.edu.ar
  imagenes?: { mimeType: string; base64: string }[];
}

// Contenido principal (sin encabezado, menú ni pie) y los PDFs que enlaza.
export function textoSitio(html: string, pagina: string): Omit<PaginaSitio, 'url' | 'imagenes'> {
  const $ = cheerio.load(html);
  const titulo = limpio($('main h1').first().text()) || limpio($('title').first().text().split('|')[0] ?? '') || pagina;
  $('script, style, noscript, header, footer, nav, iframe, form').remove();
  $('p, div, li, td, th, tr, br, h1, h2, h3, h4, h5, h6, a, span, strong').append(' ');
  const raiz = $('main').length ? $('main') : $('body');
  const documentos = [...new Set(raiz.find('a[href]').map((_, a) => { try { return new URL($(a).attr('href')!, SITIO).href; } catch { return ''; } }).get())]
    .filter((h) => PDF_PERMITIDO.test(h))
    .slice(0, MAX_DOCUMENTOS);
  return { pagina, titulo, texto: limpio(raiz.text()), documentos };
}

// Un PDF enlazado que no se pudo bajar o abrir: su línea en el texto sigue así, con el link.
const DOCUMENTO_NO_LEIDO = '] (no se pudo leer: ';
export const falloDocumento = (p: { texto: string }): boolean => p.texto.includes(DOCUMENTO_NO_LEIDO);

export class Sitio {
  // ~10.000 direcciones. No se guarda acá: la tool lo guarda en la copia local, que uade_refresh descarta.
  async sitemap(): Promise<string> {
    return (await safeFetch(`${SITIO}/sitemap.xml`)).text();
  }

  async buscar(consulta: string): Promise<Resultado[]> {
    return buscarEnSitemap(await this.sitemap(), consulta);
  }

  async pagina(entrada: string): Promise<PaginaSitio> {
    const pagina = pathDelSitio(entrada);
    const res = await safeFetch(`${SITIO}${pagina}`);
    // Una redirección puede terminar en otro host de los que el MCP lee: eso ya no es el sitio público.
    if (res.url.origin !== SITIO) throw new ErrorDeUso(`${pagina} no está en www.uade.edu.ar: redirige a ${res.url.href}, que esta tool no lee. Abrí esa dirección en el navegador.`);
    if (res.status >= 400) throw new ErrorDeUso(`www.uade.edu.ar respondió ${res.status} para ${pagina}. Buscá la página con query.`);
    const p = textoSitio(res.text(), pagina);
    let texto = p.texto;
    let imagenes: PaginaSitio['imagenes'];
    for (const doc of p.documentos) {
      const nombre = decodeURIComponent(doc.split('/').pop()!);
      try {
        const pdf = await safeFetch(doc);
        if (!ORIGEN_PDF.test(pdf.url.origin)) throw new Error('el PDF redirige fuera del sitio');
        const bytes = pdf.body;
        const d = await textoOImagenes((await leerPdf(bytes)).texto, bytes);
        texto += `\n\n[Documento: ${nombre}] ${d.texto}`;
        if (d.imagenes?.length) imagenes = [...(imagenes ?? []), ...d.imagenes];
      } catch {
        texto += `\n\n[Documento: ${nombre}${DOCUMENTO_NO_LEIDO}${doc})`;
      }
    }
    return { ...p, url: res.url.href, texto, imagenes };
  }
}
