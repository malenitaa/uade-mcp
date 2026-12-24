// uade_website: el sitio oficial (www.uade.edu.ar), público. Busca páginas por las palabras de su
// dirección (sitemap) y lee una página con los PDFs que enlaza. Si no coincide con WebCampus, vale
// WebCampus: la respuesta lo recuerda.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Permission } from '../auth/permissions.js';
import { cache, TTL } from '../cache/cache.js';
import { fragmentos } from '../sources/docs/fragmentos.js';
import { buscarEnSitemap, falloDocumento, Sitio, type PaginaSitio } from '../sources/sitio/index.js';
import { ErrorDeUso } from '../error-de-uso.js';
import { UNTRUSTED_NOTE } from '../untrusted.js';
import { CON_IMAGENES, READ_ONLY, run } from './common.js';

const MAX_TEXTO = 8000;
export const SI_NO_COINCIDE =
  'Si esto no coincide con lo que dicen WebCampus o sus PDFs, vale WebCampus. Contalo así: lo de WebCampus como dato, y "en uade.edu.ar indica …, mejor consultarlo".';

export function registerSitioTools(server: McpServer, granted: ReadonlySet<Permission>, sitio = new Sitio()): void {
  // Si algún PDF enlazado falló, la página se guarda por poco tiempo: la próxima consulta lo vuelve a intentar.
  const leer = async (pagina: string) => cache.get(`sitio:${pagina}`, TTL.dia, () => sitio.pagina(pagina), (p) => (falloDocumento(p) ? TTL.fallo : TTL.dia));

  const mostrar = (p: PaginaSitio, query?: string) => {
    const { imagenes, texto, ...resto } = p;
    if (query) {
      const f = fragmentos(texto, query);
      return { ...resto, fragmentos: f.length ? f : [`No aparece "${query}" en el texto de esta página.`], [CON_IMAGENES]: imagenes };
    }
    const recortado = texto.length > MAX_TEXTO;
    return { ...resto, texto: recortado ? `${texto.slice(0, MAX_TEXTO)} … (recortado: pasá query para buscar una parte)` : texto, [CON_IMAGENES]: imagenes };
  };

  server.registerTool(
    'uade_website',
    {
      title: 'UADE public website (www.uade.edu.ar)',
      description:
        'Read-only, public, no session. The official site has things WebCampus does not: scholarship schedule and rules (becas, cronograma de becas), re-enrollment (reinscripciones), FAQs, internships and job posts (pasantías, búsquedas laborales), exchange agreements, admission (SIA) schedule, campuses, events. query alone: finds pages by the words of their address and reads the best one (returns the other matches too). page (an address like /uade-faqs/ or a www.uade.edu.ar URL): reads that page and up to 3 PDFs it links; add query to get only the relevant passages. Use WebCampus tools first for anything they cover; if this site says something different, WebCampus wins: give the WebCampus fact and add "en uade.edu.ar indica …, mejor consultarlo".',
      inputSchema: {
        query: z.string().min(3).max(80).optional(),
        page: z.string().min(1).max(300).optional().describe('address on www.uade.edu.ar, e.g. /informacion-para/ingresantes/becas/cronograma-de-becas/'),
      },
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    ({ query, page }) =>
      run(granted, 'webcampus.leer', async () => {
        if (!query && !page) throw new ErrorDeUso('Pasá query (qué buscás) o page (la dirección de la página).');
        if (page) {
          const { value, actualizado } = await leer(page);
          return { actualizado, aviso: UNTRUSTED_NOTE, siNoCoincide: SI_NO_COINCIDE, ...mostrar(value, query) };
        }
        const resultados = buscarEnSitemap((await cache.get('sitio:mapa', TTL.dia, () => sitio.sitemap())).value, query!);
        if (!resultados.length) return { aviso: UNTRUSTED_NOTE, resultados, nota: `No encontré páginas de www.uade.edu.ar con "${query}" en su dirección. Probá con otras palabras.` };
        const { value, actualizado } = await leer(resultados[0]!.pagina);
        return { actualizado, aviso: UNTRUSTED_NOTE, siNoCoincide: SI_NO_COINCIDE, resultados, leida: mostrar(value, query) };
      }),
  );
}
