// webcampus_course_materials con archivos de los que no sale texto (#97): un PDF escaneado manda sus
// imágenes; un .docx con contraseña o vacío y un .pptx de fotos dicen que no se pudieron leer.
// Nunca un bloque vacío. Sin red: todo sintético.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { levantar, type Simulada } from './etapas/uade-simulada.js';
import { pdfMinimo } from './pdf-minimo.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

// PDF de una página con una foto pegada y nada de texto (un apunte escaneado).
const escaneado = pdfMinimo('q 200 0 0 200 0 0 cm /Im1 Do Q', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]));
// Un .docx con contraseña no es un zip: Office lo guarda como contenedor OLE (D0 CF 11 E0…).
const conClave = new Uint8Array(4096); conClave.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ARCHIVOS: Record<string, Uint8Array> = {
  'apunte escaneado.pdf': escaneado,
  'parcial con clave.docx': conClave,
  'vacio.docx': new Uint8Array(),
  'fotos.pptx': zipSync({ 'ppt/slides/slide1.xml': strToU8('<p:sld><p:pic/></p:sld>'), 'ppt/slides/slide2.xml': strToU8('<p:sld><p:pic/></p:sld>') }),
  'mitad fotos.pptx': zipSync({ 'ppt/slides/slide1.xml': strToU8('<p:sld><p:pic/></p:sld>'), 'ppt/slides/slide2.xml': strToU8('<p:sld><a:t>Unidad dos</a:t></p:sld>') }),
};
const RAIZ = '/sites/Section_1/Materiales de clase';
let s: Simulada;
beforeAll(async () => {
  s = await levantar((u) => {
    if (u.hostname !== 'uadeeduar.sharepoint.com') return undefined;
    const p = decodeURIComponent(u.pathname);
    if (p.endsWith('/Folders')) return Response.json({ value: [] });
    if (p.endsWith('/Files')) return Response.json({ value: Object.keys(ARCHIVOS).map((Name) => ({ Name, ServerRelativeUrl: `${RAIZ}/${Name}`, Length: '2048' })) });
    const n = Object.keys(ARCHIVOS).find((x) => p.includes(`/${x}'`));
    return n ? new Response(ARCHIVOS[n] as never) : undefined;
  });
});
afterAll(() => s.cerrar());

const leer = (read: string) => s.llamar('webcampus_course_materials', { idAula: '900001', read });

describe('webcampus_course_materials con un archivo del que no sale texto', () => {
  it('un PDF escaneado manda la imagen y dice que es un escaneo', async () => {
    const r = await leer('apunte escaneado.pdf');
    expect(r.isError).toBe(false);
    expect(r.imagenes).toBeGreaterThan(0);
    expect(r.data.texto).toContain('PDF escaneado');
    expect(r.data.archivo).toBe('apunte escaneado.pdf');
  });

  it.each(['parcial con clave.docx', 'vacio.docx'])('%s: dice en castellano que no se pudo leer y nombra webcampus_save_material', async (read) => {
    const r = await leer(read);
    expect(r.isError).toBe(true);
    expect(r.texto).toContain(`No pude leer ${read}`);
    expect(r.texto).toContain('webcampus_save_material');
  });

  it('un .pptx de fotos avisa que las diapositivas no tienen texto', async () => {
    const r = await leer('fotos.pptx');
    expect(r.isError).toBe(true);
    expect(r.texto).toMatch(/diapositivas no tienen texto/);
    expect(r.texto).toContain('webcampus_save_material');
  });

  it('un .pptx con texto en alguna diapositiva se lee igual que antes', async () => {
    const r = await leer('mitad fotos.pptx');
    expect(r.isError).toBe(false);
    expect(r.data.texto).toContain('[Diapositiva 1] \n[Diapositiva 2] Unidad dos');
  });
});
