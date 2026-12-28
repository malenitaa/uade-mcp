// webcampus_news newsId: se bajan hasta cuatro adjuntos por novedad; los demás se nombran, con su
// link y una nota que dice cómo pedirlos (#135). Servidor real contra la UADE simulada, sin red.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

type Adjunto = { nombre: string; texto?: string; link?: string; nota?: string };
const novedad = (hrefs: string[]) =>
  `<div id="ctl00_ContentPlaceHolderMain_Pnl_Novedad"><h3>Cronogramas</h3>${hrefs.map((h, i) => `<a href="${h}">Sede ${i + 1}</a>`).join('')}</div>`;
const cronograma = (i: number) => `/DocsDownload/Novedades/cronograma${i}.txt`;
const NOVEDADES: Record<string, string> = {
  1001: novedad([1, 2, 3, 4, 5, 6].map(cronograma)),
  1002: novedad([1, 2, 3, 4].map(cronograma)),
  // Después del cuarto: con barras invertidas (como las escribe WebCampus), de otro sitio y uno que no es una URL.
  1003: novedad([...[1, 2, 3, 4].map(cronograma), '..\\DocsDownload\\Novedades\\sede centro.txt', 'https://dre.uade.edu.ar/guia.pdf', 'https://[roto/x.pdf']),
};

let s: Simulada;
beforeAll(async () => {
  s = await levantar((u) => {
    if (u.origin !== WC) return undefined;
    if (u.pathname === '/MiContenido/Novedades.aspx') return new Response(NOVEDADES[u.searchParams.get('Id')!]);
    if (u.pathname.startsWith('/DocsDownload/')) return new Response(`contenido de ${u.pathname}`);
    return undefined;
  });
});
afterAll(() => s.cerrar());

const pedir = async (newsId: string) => {
  const desde = s.pedidos.length;
  const r = await s.llamar('webcampus_news', { newsId });
  expect(r.isError, r.texto).toBe(false);
  return { adjuntos: r.data.adjuntos as Adjunto[], bajados: s.pedidos.slice(desde).filter((p) => !p.includes('/MiContenido/Novedades.aspx') && p.startsWith(WC)) };
};

describe('webcampus_news: una novedad con más de cuatro adjuntos', () => {
  it('nombra los seis: cuatro leídos y dos con link y nota, sin bajar más de cuatro', async () => {
    const { adjuntos, bajados } = await pedir('1001');
    expect(adjuntos.map((a) => a.nombre)).toEqual([1, 2, 3, 4, 5, 6].map((i) => `cronograma${i}.txt`));
    for (const [i, a] of adjuntos.slice(0, 4).entries()) {
      expect(a.texto).toContain(`contenido de ${cronograma(i + 1)}`);
      expect(a.nota).toBeUndefined();
    }
    for (const [i, a] of adjuntos.slice(4).entries()) {
      expect(a.texto).toBeUndefined();
      expect(a.link).toBe(WC + cronograma(i + 5));
      expect(a.nota).toMatch(/no lo leí.*link/i);
    }
    expect(bajados).toEqual([1, 2, 3, 4].map((i) => WC + cronograma(i)));
  });

  it('el link de cada adjunto no leído se puede pasar en link y se lee', async () => {
    const { adjuntos } = await pedir('1001');
    const links = adjuntos.flatMap((a) => a.link ?? []);
    expect(links).toHaveLength(2);
    for (const link of links) {
      const r = await s.llamar('webcampus_news', { link });
      expect(r.isError, r.texto).toBe(false);
      expect(r.data.texto).toContain(`contenido de ${new URL(link).pathname}`);
    }
  });

  it('con cuatro justos no agrega links ni notas', async () => {
    const { adjuntos } = await pedir('1002');
    expect(adjuntos).toHaveLength(4);
    expect(adjuntos.filter((a) => a.link || a.nota)).toEqual([]);
  });

  it('el link sale completo aunque la novedad lo escriba relativo, y uno mal escrito no tira abajo el resto', async () => {
    const { adjuntos } = await pedir('1003');
    expect(adjuntos.slice(4).map((a) => a.link)).toEqual([`${WC}/DocsDownload/Novedades/sede%20centro.txt`, 'https://dre.uade.edu.ar/guia.pdf', undefined]);
    expect(adjuntos[4]!.nombre).toBe('sede centro.txt');
    expect(adjuntos[6]).toMatchObject({ nombre: 'https://[roto/x.pdf', nota: expect.any(String) });
  });
});
