// #119: cuando UADE tarda, no hay internet o un apunte está roto, el error dice qué pasó y qué hacer, en castellano.
import { zipSync } from 'fflate';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

const RAIZ = '/sites/Section_1/Materiales de clase';
const texto = (t: string) => new TextEncoder().encode(t);
// Un .docx con el contenido comprimido dañado: el zip se abre, la parte de adentro no.
const docxRoto = zipSync({ 'word/document.xml': texto('<w:t>hola</w:t>'.repeat(200)) });
docxRoto.fill(0xff, 47, 60);
// Un PDF que abre, con una segunda página que no existe.
const paginaRota = texto(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Count 2 /Kids [3 0 R 4 0 R]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 100 100]>> endobj
trailer <</Root 1 0 R>>
%%EOF`);
const ARCHIVOS: Record<string, Uint8Array> = {
  'roto.pdf': texto('esto no es un pdf'),
  'pagina-rota.pdf': paginaRota,
  'caso.xls': texto('<html>login</html>'),
  'viejo.doc': texto('no es un doc'),
  'roto.docx': docxRoto,
  'vacio.xlsx': zipSync({ 'otra-cosa.xml': texto('<a/>') }),
};
let responder: (() => Response) | null = null;
let s: Simulada;
beforeAll(async () => {
  s = await levantar((u) => {
    if (responder && u.origin === WC) return responder();
    if (u.hostname !== 'uadeeduar.sharepoint.com') return undefined;
    const p = decodeURIComponent(u.pathname);
    if (p.endsWith('/Folders')) return Response.json({ value: [] });
    if (p.endsWith('/Files')) return Response.json({ value: Object.keys(ARCHIVOS).map((Name) => ({ Name, ServerRelativeUrl: `${RAIZ}/${Name}`, Length: '20' })) });
    const n = Object.keys(ARCHIVOS).find((x) => p.includes(`/${x}'`));
    return n ? new Response(ARCHIVOS[n] as never) : undefined;
  });
});
afterEach(() => { responder = null; });
afterAll(() => s.cerrar());
const INGLES = /\b(the|was|failed|invalid|unable|could not|timeout|aborted|terminated|structure|file|undefined|unexpected)\b/i;

describe('un apunte dañado', () => {
  it.each(Object.keys(ARCHIVOS))('%s: lo nombra, dice qué puede pasar y ofrece guardarlo', async (read) => {
    const r = await s.llamar('webcampus_course_materials', { idAula: '900001', read });
    expect(r.isError).toBe(true);
    expect(r.texto).toMatch(new RegExp(`^No pude leer ${read.replace('.', '\\.')}: El archivo está dañado, tiene contraseña o no es del tipo que dice su nombre\\. .*webcampus_save_material`));
    expect(r.texto).not.toMatch(INGLES);
  });
});

describe('la red', () => {
  const demora = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const aMitad = (err: Error) => () => new Response(new ReadableStream({ start: (c) => c.error(err) }));
  const pedir = async (f: () => Response) => {
    responder = f;
    const r = await s.llamar('webcampus_attendance', { idAula: '900777' });
    expect(r.isError).toBe(true);
    expect(r.texto).not.toMatch(INGLES);
    return r.texto;
  };

  it.each([
    ['antes de contestar', () => { throw demora(); }],
    ['a mitad de la respuesta', aMitad(demora())],
  ])('UADE tarda, %s', async (_, f) => {
    expect(await pedir(f)).toBe('www.webcampus.uade.edu.ar tardó demasiado en responder. Puede estar lento o caído: probá de nuevo en unos minutos.');
  });

  it('Node corta antes, al intentar conectar: también es una demora', async () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), { name: 'ConnectTimeoutError', code: 'UND_ERR_CONNECT_TIMEOUT' });
    expect(await pedir(() => { throw new TypeError('fetch failed', { cause }); })).toMatch(/tardó demasiado en responder/);
  });

  it.each([
    ['no hay conexión', () => { throw new TypeError('fetch failed'); }],
    ['se corta a la mitad', aMitad(new TypeError('terminated'))],
  ])('%s', async (_, f) => {
    expect(await pedir(f)).toBe('No se pudo completar la conexión con www.webcampus.uade.edu.ar. Fijate si tenés internet; si anda, puede estar caído el sitio: probá de nuevo en unos minutos.');
  });

  it('conserva el error original y su tipo, que es con lo que se clasifica en los reportes', async () => {
    const { safeFetch } = await import('../src/net/http.js');
    const { armarReporte } = await import('../src/report/errores.js');
    for (const original of [demora(), new TypeError('fetch failed')]) {
      responder = () => { throw original; };
      const err = await safeFetch(`${WC}/HomeWC.aspx`).then(() => null, (e: Error) => e);
      expect(err!.cause).toBe(original);
      expect(armarReporte(err!, 't').tipo).toBe(original.name);
    }
  });
});

describe('un archivo dañado, por dentro', () => {
  const falla = (p: Promise<unknown>) => p.then(() => { throw new Error('tenía que fallar'); }, (e: Error) => e);

  it.each(Object.keys(ARCHIVOS))('%s: el error original llega en `cause` hasta quien lee el apunte', async (nombre) => {
    const { leerArchivo } = await import('../src/sources/docs/leer.js');
    const err = await falla(leerArchivo(nombre, ARCHIVOS[nombre]!));
    expect(err.name).toBe('ErrorDeUso');
    expect(((err.cause as Error).cause as Error).message).toBeTruthy();
  });

  it('el reporte lleva el tipo que puso la librería', async () => {
    const { leerPdf } = await import('../src/sources/calendario/index.js');
    const { armarReporte } = await import('../src/report/errores.js');
    expect(armarReporte(await falla(leerPdf(ARCHIVOS['roto.pdf']!)), 't').tipo).toBe('InvalidPDFException');
  });

  it('con una copia guardada, no dice que UADE no respondió: respondió, y lo que falló es leerlo', async () => {
    const { Cache } = await import('../src/cache/cache.js');
    const { leerPdf } = await import('../src/sources/calendario/index.js');
    let ahora = 0;
    const c = new Cache(undefined, undefined, true, () => ahora);
    await c.get('programa:prueba', 1, async () => 'viejo');
    ahora = 2;
    const r = await c.get<unknown>('programa:prueba', 1, () => leerPdf(ARCHIVOS['roto.pdf']!));
    expect(r).toEqual({ value: 'viejo', actualizado: '1970-01-01T00:00:00.000Z (copia guardada, no se pudo actualizar: el MCP no pudo leer la respuesta)' });
  });
});
