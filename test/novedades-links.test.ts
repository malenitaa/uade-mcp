// webcampus_news: cada link que devuelve se puede volver a pasar en link (#131), y link sigue sin leer
// páginas de WebCampus que no son adjuntos. Servidor real contra la UADE simulada, sin red.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

// Cada banner: el href como lo escribe WebCampus, la URL completa que tiene que salir y qué se
// espera al pasarla en link.
const USABLES: [caso: string, href: string, link: string, respuesta: object][] = [
  ['novedad, relativo', 'MiContenido/Novedades.aspx?Id=1001&EsDC=False', `${WC}/MiContenido/Novedades.aspx?Id=1001&EsDC=False`, { id: '1001', titulo: 'Novedad ficticia uno' }],
  ['novedad, con barra invertida', 'MiContenido\\Novedades.aspx?Id=1001&EsDC=False', `${WC}/MiContenido/Novedades.aspx?Id=1001&EsDC=False`, { id: '1001', titulo: 'Novedad ficticia uno' }],
  ['novedad, desde otra carpeta y en minúsculas', '../micontenido/novedades.aspx?esdc=false&id=1001', `${WC}/micontenido/novedades.aspx?esdc=false&id=1001`, { id: '1001', titulo: 'Novedad ficticia uno' }],
  ['novedad, con http', 'http://www.webcampus.uade.edu.ar/MiContenido/Novedades.aspx?Id=1001', 'http://www.webcampus.uade.edu.ar/MiContenido/Novedades.aspx?Id=1001', { id: '1001', titulo: 'Novedad ficticia uno' }],
  ['evento de la agenda', 'MiContenido/Agenda.aspx?Id=777&EsActiv=False', `${WC}/MiContenido/Agenda.aspx?Id=777&EsActiv=False`, { id: '777', titulo: 'Charla ficticia (19/10)' }],
  ['sección por ítem del menú', `${WC}/Principal.aspx?MenuItemId=443`, `${WC}/Principal.aspx?MenuItemId=443`, { nota: expect.stringMatching(/webcampus_section.*section becas\./) }],
  ['sección con dos lecturas', 'Principal.aspx?MenuItemId=160', `${WC}/Principal.aspx?MenuItemId=160`, { nota: expect.stringMatching(/webcampus_section.*section aranceles_pdf o aranceles\./) }],
  ['sección por ruta', '/MiContenido/Wifi.aspx', `${WC}/MiContenido/Wifi.aspx`, { nota: expect.stringMatching(/webcampus_section.*section wifi\./) }],
  ['adjunto de WebCampus, relativo', 'DocsDownload/Novedades/aviso.txt', `${WC}/DocsDownload/Novedades/aviso.txt`, { texto: expect.stringContaining('contenido del aviso') }],
  ['sitio fuera del MCP', 'https://parking.uade.edu.ar/', 'https://parking.uade.edu.ar/', { nota: expect.stringContaining('fuera del MCP') }],
];
// Páginas de WebCampus que el MCP no lee por link: el banner sale con su URL, pero no se piden.
const NO_HABILITADAS: [caso: string, href: string][] = [
  ['débito automático', 'Principal.aspx?MenuItemId=508'],
  ['pagos', 'Contenidos/PagoOnline.aspx'],
  ['cuenta corriente', 'Contenidos/CuentaCorrientes.aspx'],
  ['datos personales', 'Principal.aspx?MenuItemId=303'],
  ['datos personales, por ruta', 'Contenidos/DatosPersonales.aspx'],
  ['buscador de personas', 'Principal.aspx?MenuItemId=253'],
  ['ítem del menú que no es una sección conocida', 'Principal.aspx?MenuItemId=4431'],
  ['datos personales con una sección conocida de más', 'Principal.aspx?MenuItemId=303&MenuItemId=443'],
  ['novedad sin número', 'MiContenido/Novedades.aspx?Id=abc'],
  ['otra página con Id de novedad', 'Contenidos/DatosPersonales.aspx?Id=1001'],
];
const banners = (hrefs: string[]) =>
  `<div class="carousel">${hrefs.map((h, i) => `<div class="carousel-item"><a href="${h}" data-label="Banner ${i}"><img src="../ImgPublicidad/a.png"/></a></div>`).join('')}</div>`;
const FIXTURE = readFileSync(new URL('./fixtures/webcampus/home.html', import.meta.url), 'utf8');

let s: Simulada;
let links: (string | undefined)[];
beforeAll(async () => {
  s = await levantar((u) => {
    if (u.href === 'https://comunicacion.short.gy/AAAAAA') return new Response(null, { status: 302, headers: { location: 'https://dre.uade.edu.ar/campania.pdf' } });
    if (u.origin !== WC) return undefined;
    // El home de siempre, con los banners de este archivo adelante.
    if (u.pathname === '/HomeWC.aspx') return new Response(banners([...USABLES.map((b) => b[1]), ...NO_HABILITADAS.map((b) => b[1])]) + FIXTURE);
    if (u.pathname.startsWith('/DocsDownload/')) return new Response('contenido del aviso');
    return undefined;
  });
  const r = await s.llamar('webcampus_news');
  links = (r.data.banners as { link?: string }[]).map((b) => b.link);
});
afterAll(() => s.cerrar());

const pasar = async (link: string) => {
  const desde = s.pedidos.length;
  const r = await s.llamar('webcampus_news', { link });
  return { ...r, pedidos: s.pedidos.slice(desde) };
};

describe('webcampus_news: los links que devuelve', () => {
  it('son todos URLs completas', () => {
    expect(links.slice(0, USABLES.length)).toEqual(USABLES.map((b) => b[2]));
    const conLink = links.filter((l) => l !== undefined);
    expect(conLink).toHaveLength(USABLES.length + NO_HABILITADAS.length + 3); // 3 del fixture; los demás son "#"
    for (const l of conLink) expect(new URL(l).protocol).toMatch(/^https?:$/);
  });

  it.each(USABLES.map((b, i) => [b[0], i] as const))('%s: se puede pasar en link', async (_caso, i) => {
    const r = await pasar(links[i]!);
    expect(r.isError, r.texto).toBe(false);
    expect(r.data).toMatchObject(USABLES[i]![3]);
  });

  it('cada banner del fixture se puede pasar en link', async () => {
    const delFixture = links.slice(USABLES.length + NO_HABILITADAS.length).filter((l) => l !== undefined);
    expect(delFixture).toHaveLength(3);
    for (const l of delFixture) {
      const r = await pasar(l);
      expect(r.isError, `${l} → ${r.texto}`).toBe(false);
      expect(r.data.texto ?? r.data.nota, l).toBeTruthy();
    }
  });

  it('una sección conocida no se pide por link, y con los argumentos que dice la nota se lee', async () => {
    const r = await pasar(`${WC}/Principal.aspx?MenuItemId=443`);
    expect(r.pedidos).toEqual([]);
    const section = /section (\w+)\.$/.exec(r.data.nota)![1]!;
    const leida = await s.llamar('webcampus_section', { section });
    expect(leida.isError, leida.texto).toBe(false);
    expect(leida.data).toMatchObject({ seccion: 'becas', texto: expect.any(String) });
  });
});

describe('webcampus_news: link sigue sin leer cualquier página de WebCampus', () => {
  it.each(NO_HABILITADAS.map((b, i) => [b[0], i] as const))('%s: se rechaza sin pedirla', async (_caso, i) => {
    const r = await pasar(links[USABLES.length + i]!);
    expect(r.isError, r.texto).toBe(true);
    expect(r.texto).toContain('Solo se leen adjuntos publicados en WebCampus');
    expect(r.pedidos).toEqual([]);
  });
});
