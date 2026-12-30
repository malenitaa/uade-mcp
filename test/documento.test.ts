// Un solo camino para los documentos de UADE (links de banners y novedades, secciones de WebCampus,
// calendario): texto si se lee; si no, las fotos de un escaneo o las páginas dibujadas; si nada sale,
// un texto que lo dice. Los PDFs se arman acá, mínimos y sintéticos; la imagen es la del banner de prueba.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { utils, write } from 'xlsx';
import { leerArchivo, leerDocumento, MAX_BYTES_IMAGEN } from '../src/sources/docs/leer.js';
import { comoLlego, SIN_CONTENIDO, TEXTO_DIBUJADO, TEXTO_ESCANEADO, TEXTO_ILEGIBLE, textoOImagenes } from '../src/sources/docs/legible.js';
import { paginasComoImagenes } from '../src/sources/docs/pdf-paginas.js';
import { pdfMinimo } from './pdf-minimo.js';

const png = new Uint8Array(readFileSync(new URL('./fixtures/webcampus/banner.png', import.meta.url)));
const ilegible = new Uint8Array(readFileSync(new URL('./fixtures/calendario/cronos_inscrip_previos.pdf', import.meta.url)));
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);

describe('textoOImagenes', () => {
  it('texto legible: el texto, sin imágenes', async () => {
    const r = await textoOImagenes('Requisitos para promocionar: 7 en cada parcial.', pdfMinimo(''));
    expect(r).toEqual({ texto: 'Requisitos para promocionar: 7 en cada parcial.' });
    expect(comoLlego(r)).toBe('texto');
  });

  it('códigos de control (fuentes sin mapa de caracteres): las páginas dibujadas, no la basura', async () => {
    const r = await textoOImagenes('\u001f\u001e\u001d\u001c \u001b\u001a\u0019', ilegible);
    expect(r.texto.startsWith(TEXTO_ILEGIBLE)).toBe(true);
    expect(r.texto).not.toMatch(/[\u0000-\u0008\u000e-\u001f]/);
    expect(r.imagenes).toHaveLength(1);
    expect(comoLlego(r)).toBe('imagen');
  });

  it('sin texto y con una foto (escaneo): la foto tal cual', async () => {
    const r = await textoOImagenes('', pdfMinimo('q 200 0 0 200 0 0 cm /Im1 Do Q', jpeg));
    expect(r.texto.startsWith(TEXTO_ESCANEADO)).toBe(true);
    expect(r.imagenes).toEqual([{ mimeType: 'image/jpeg', base64: jpeg.toString('base64') }]);
  });

  it('sin texto ni fotos, con trazos (como emergencias): la página dibujada', async () => {
    const r = await textoOImagenes('', pdfMinimo('0 0 0 rg 20 20 160 40 re f'));
    expect(r.texto.startsWith(TEXTO_DIBUJADO)).toBe(true);
    expect(r.imagenes).toHaveLength(1);
    expect(r.imagenes![0]!.mimeType).toBe('image/png');
  });

  it('una página que sale toda blanca no se manda: queda el aviso para dar el link', async () => {
    expect(await paginasComoImagenes(pdfMinimo(''))).toEqual([]);
    const r = await textoOImagenes('', pdfMinimo(''));
    expect(r).toEqual({ texto: `${SIN_CONTENIDO}: abrilo vos en el link)` });
    expect(comoLlego(r)).toBe('link');
  });
});

describe('leerArchivo', () => {
  it('una imagen va como imagen; si pasa el tope, texto que lo dice', async () => {
    const r = await leerArchivo('aviso', png);
    expect(r.imagenes).toEqual([{ mimeType: 'image/png', base64: Buffer.from(png).toString('base64') }]);
    const grande = new Uint8Array(MAX_BYTES_IMAGEN + 1);
    grande.set(png.subarray(0, 8));
    expect(await leerArchivo('aviso.png', grande)).toEqual({ texto: expect.stringContaining('tope de 1,5 MB') });
  });

  it('un PDF sin extensión en el nombre se reconoce por sus primeros bytes y pasa por textoOImagenes', async () => {
    const r = await leerArchivo('Requisitos', pdfMinimo('0 0 0 rg 20 20 160 40 re f'));
    expect(r.texto.startsWith(TEXTO_DIBUJADO)).toBe(true);
    expect(r.imagenes).toHaveLength(1);
  });

  it('texto plano sin extensión: su texto', async () => {
    expect(await leerArchivo('cualquiera', new TextEncoder().encode('texto plano'))).toEqual({ texto: 'texto plano' });
  });
});

// Los dos formatos de Excel tienen que contar lo mismo: todas las hojas, cada una con su nombre.
describe('Excel con varias hojas', () => {
  const HOJAS: [string, string[][]][] = [
    ['Enunciado', [['Caso', 'Consigna'], ['1', 'Calcular el costo']]],
    ['Datos', [['Concepto', 'Monto'], ['Alquiler', '100']]],
    ['Resolución', [['Total', '100']]],
  ];
  const xlsx = async (hojas: [string, string[][]][]) => {
    const datos = hojas.map(([sheet, filas]) => ({ sheet, data: filas.map((f) => f.map((value) => ({ value }))) }));
    return new Uint8Array(await (writeXlsxFile(datos as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());
  };
  const xls = (hojas: [string, string[][]][]) => {
    const libro = utils.book_new();
    for (const [nombre, filas] of hojas) utils.book_append_sheet(libro, utils.aoa_to_sheet(filas), nombre);
    return new Uint8Array(write(libro, { type: 'array', bookType: 'xls' }));
  };
  const ESPERADO = '[Hoja Enunciado]\nCaso\tConsigna\n1\tCalcular el costo\n[Hoja Datos]\nConcepto\tMonto\nAlquiler\t100\n[Hoja Resolución]\nTotal\t100';

  it('un .xlsx trae las tres, cada una con su rótulo', async () => {
    expect(await leerDocumento('ejercicio.xlsx', await xlsx(HOJAS))).toEqual({ texto: ESPERADO, recortado: false });
  });

  it('un .xls con las mismas hojas sale igual', async () => {
    expect(await leerDocumento('ejercicio.xls', xls(HOJAS))).toEqual({ texto: ESPERADO, recortado: false });
  });

  it('el contenido manda sobre la extensión: un .xlsx guardado como .xls sale igual', async () => {
    const conVacia: [string, string[][]][] = [['Uno', [['a', 'b "c"']]], ['Dos', [['d']]]];
    const bytes = await xlsx(conVacia);
    expect(await leerDocumento('ejercicio.xls', bytes)).toEqual(await leerDocumento('ejercicio.xlsx', bytes));
  });

  it.each(['xlsx', 'xls'])('si no entra entero, se corta en el tope y lo dice (%s)', async (ext) => {
    const larga: [string, string[][]][] = [['Larga', Array.from({ length: 200 }, (_, i) => [`fila ${i}`, 'x'.repeat(100)])], ['Otra', [['no llega']]]];
    const r = await leerDocumento(`a.${ext}`, ext === 'xlsx' ? await xlsx(larga) : xls(larga));
    expect(r.recortado).toBe(true);
    expect(r.texto).toHaveLength(12_000);
    expect(r.texto.startsWith('[Hoja Larga]\nfila 0\txxx')).toBe(true);
  });

  it.each(['xlsx', 'xls'])('si lo que se corta venía después de muchas filas vacías, también lo dice (%s)', async (ext) => {
    const filas = [['arriba'], ...Array.from({ length: 13_000 }, () => []), ['abajo']];
    const r = await leerDocumento(`a.${ext}`, ext === 'xlsx' ? await xlsx([['H', filas]]) : xls([['H', filas]]));
    expect(r).toEqual({ texto: '[Hoja H]\narriba', recortado: true });
  });

  // #148: la librería da las fechas en UTC; pasadas a texto en la hora de Argentina caían en el día anterior.
  it('en un .xlsx, una celda de fecha y una de hora salen como se ven en Excel', async () => {
    const fecha = (...f: [number, number, number, number?, number?]) => ({ value: new Date(Date.UTC(...f)), type: Date, format: 'dd/mm/yyyy hh:mm' });
    const hora = (h: number) => ({ value: h / 24, type: Number, format: 'hh:mm' });
    const filas = [[{ value: 'Parcial' }, fecha(2030, 1, 1), hora(18.5)], [{ value: 'Final' }, fecha(2030, 11, 31, 8, 5), hora(0)]];
    const bytes = new Uint8Array(await (writeXlsxFile([{ sheet: 'Fechas', data: filas }] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());
    expect((await leerDocumento('fechas.xlsx', bytes)).texto).toBe('[Hoja Fechas]\nParcial\t01/02/2030\t18:30\nFinal\t31/12/2030 08:05\t00:00');
  });

  it('un Excel sin ningún dato no pasa por leído', async () => {
    await expect(leerArchivo('vacio.xlsx', await xlsx([['Hoja1', []], ['Hoja2', []]]))).rejects.toThrow('No pude leer vacio.xlsx');
    await expect(leerArchivo('vacio.xls', xls([['Hoja1', []], ['Hoja2', []]]))).rejects.toThrow('No pude leer vacio.xls');
  });
});

describe('doctor: resumenDocumentos', () => {
  it('cuenta texto, imagen y solo link; avisa con los nombres de los que quedaron sin contenido', async () => {
    const { resumenDocumentos } = await import('../src/cli/doctor.js');
    expect(resumenDocumentos([
      { nombre: 'normas.pdf', texto: 'Artículo 1: la asistencia mínima es del 75 %.' },
      { nombre: 'emergencia.pdf', texto: `${TEXTO_DIBUJADO}; van 2 imágenes)`, imagenes: [{}, {}] },
      { nombre: 'promo.pdf', texto: `${SIN_CONTENIDO}: abrilo vos en el link)` },
      { nombre: 'roto.pdf' },
    ])).toEqual(['aviso', '4 documentos: 1 como texto, 1 como imagen, 2 solo link; sin contenido: promo.pdf, roto.pdf']);
    expect(resumenDocumentos([{ nombre: 'a.pdf', texto: 'Texto legible del documento.' }])).toEqual(['ok', '1 documento: 1 como texto, 0 como imagen, 0 solo link']);
  });
});
