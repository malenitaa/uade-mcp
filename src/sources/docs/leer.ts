// Extrae el texto de un documento ya descargado (PDF, Word .docx/.doc, Excel .xlsx/.xls,
// PowerPoint .pptx), para que el agente lo lea sin que la persona lo suba ni use la terminal.
// Todo en memoria. Los Casos de UADE suelen venir en .doc/.xls viejos, por eso se soportan.
import { Unzip, UnzipInflate } from 'fflate';
import WordExtractor from 'word-extractor';
import { read as leerXls, utils as xlsUtils, type WorkBook, type WorkSheet } from 'xlsx';
import { leerPdf } from '../calendario/index.js';
import { hojasDeXlsx, MAX_DESCOMPRIMIDO, textoDeCelda } from '../webcampus/previos.js';
import { ErrorDeUso } from '../../error-de-uso.js';
import { ArchivoDanadoError } from './danado.js';
import { textoOImagenes, type PdfLegible } from './legible.js';
import { aBase64 } from './pdf-imagenes.js';

const MAX_TEXTO = 12000;
const MAX_COLUMNAS = 16384; // las de Excel

export function tipoLegible(nombre: string): boolean {
  return /\.(pdf|xlsx|xls|docx|doc|pptx|txt|csv|md)$/i.test(nombre);
}

// Lee archivos de un zip (docx/pptx) cuyo nombre matchea `filtro`, concatenando su contenido.
// Cuenta los bytes REALES que salen (los tamaños que declara el zip se pueden falsear) y corta al
// pasar el tope: un "zip bomb" disfrazado de apunte no agota la memoria.
function partesDeZip(bytes: Uint8Array, filtro: RegExp): string[] {
  const partes: { nombre: string; data: Uint8Array }[] = [];
  let total = 0;
  const unzip = new Unzip((file) => {
    if (!filtro.test(file.name)) return; // no se arranca: fflate lo saltea
    const trozos: Uint8Array[] = [];
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      total += chunk.length;
      if (total > MAX_DESCOMPRIMIDO) throw new Error('El documento es sospechosamente grande al descomprimirlo; no se abrió.');
      trozos.push(chunk);
      if (final) {
        const total = trozos.reduce((n, c) => n + c.length, 0);
        const buf = new Uint8Array(total);
        let off = 0;
        for (const c of trozos) { buf.set(c, off); off += c.length; }
        partes.push({ nombre: file.name, data: buf });
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
  } catch (err) {
    throw total > MAX_DESCOMPRIMIDO ? err : new ArchivoDanadoError(err);
  }
  // slideN.xml en orden numérico; document.xml es único.
  partes.sort((a, b) => a.nombre.localeCompare(b.nombre, undefined, { numeric: true }));
  return partes.map((p) => new TextDecoder().decode(p.data));
}

const ENTIDADES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

// De una sola pasada: "&amp;lt;" es el texto "&lt;", no un "<".
function sinEntidades(s: string): string {
  return s.replace(/&(?:(lt|gt|amp|quot|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (todo, nombre, dec, hex) => {
    if (nombre) return ENTIDADES[nombre]!;
    const codigo = dec ? Number(dec) : parseInt(hex, 16);
    return codigo <= 0x10ffff ? String.fromCodePoint(codigo) : todo;
  });
}

// Texto de un XML de Word ("w") o PowerPoint ("a"), recorrido una sola vez de punta a punta. Los
// tramos de un párrafo van pegados: Office parte una palabra en varios al corregirla o cambiarle el
// formato. Separan los párrafos, los saltos manuales y las filas (renglón), y las tabulaciones y las
// celdas (tabulación).
function textoDeXml(xml: string, ns: 'w' | 'a'): string {
  let out = '';
  let sep = ''; // lo que va antes del próximo texto; así no quedan separadores repetidos ni al final
  let celda = -1; // largo de `out` al abrir la celda: si no cambió, la celda sigue vacía
  let enTabs = false; // <w:tabs> define tabulaciones del formato con la misma etiqueta que las del texto
  const renglon = () => { if (out.length !== celda) sep = '\n'; };
  const agregar = (t: string) => {
    const s = t.replace(/[^\S\t]+/g, ' ');
    if (s.startsWith(' ')) sep ||= ' ';
    const cuerpo = s.replace(/^ | $/g, '');
    if (!cuerpo) return;
    out += (out && sep) + cuerpo;
    sep = s.endsWith(' ') ? ' ' : '';
  };

  let i = 0;
  while ((i = xml.indexOf('<', i)) >= 0) {
    const fin = xml.indexOf('>', i);
    if (fin < 0) break;
    const [, cierra, prefijo, nombre] = /^(\/?)(\w+):(\w+)/.exec(xml.slice(i + 1, fin)) ?? [];
    const vacia = xml[fin - 1] === '/';
    i = fin + 1;
    if (prefijo !== ns) continue;
    if (nombre === 't' && !cierra && !vacia) {
      const hasta = xml.indexOf('<', i);
      if (hasta < 0) break;
      agregar(sinEntidades(xml.slice(i, hasta)));
      i = hasta;
    } else if (nombre === 'p') {
      // Al abrir solo separa si quedó texto en el renglón: un cuadro de texto adentro de un párrafo.
      if (cierra || vacia || sep === '' || sep === ' ') renglon();
    } else if (nombre === 'tabs') enTabs = !cierra && !vacia;
    else if (nombre === 'tc') {
      if (cierra) { sep = out.length === celda ? sep + '\t' : '\t'; celda = -1; }
      else celda = out.length;
    } else if (cierra) { if (nombre === 'tr') sep = '\n'; }
    else if (nombre === 'br' || nombre === 'cr') renglon();
    else if (nombre === 'tab' && ns === 'w' && !enTabs) sep = sep === ' ' ? '\t' : sep + '\t';
    else if (nombre === 'noBreakHyphen') agregar('-');
  }
  return out.trim();
}

// Un renglón por fila y una tabulación entre celdas, con el nombre de cada hoja. Se corta al llegar al
// tope de texto: lo que sigue no se iba a mostrar.
function textoDeHojas(hojas: Iterable<{ nombre: string; filas: Iterable<Iterable<unknown>> }>): { texto: string; recortado: boolean } {
  let texto = '';
  let conDatos = false;
  for (const { nombre, filas } of hojas) {
    texto += `${texto && '\n'}[Hoja ${nombre}]`;
    for (const fila of filas) {
      let sep = '\n';
      for (const celda of fila) {
        const t = textoDeCelda(celda).slice(0, MAX_TEXTO);
        if (t.trim()) conDatos = true;
        texto += sep + t;
        sep = '\t';
        if (texto.length > MAX_TEXTO) return { texto: texto.slice(0, MAX_TEXTO), recortado: true };
      }
    }
  }
  return { texto: conDatos ? texto : '', recortado: false };
}

// Las filas de una hoja de .xls, de a una: sheet_to_csv arma solo el rango que dice la hoja.
function* filasDeXls(hoja: WorkSheet): Generator<string[]> {
  if (!hoja['!ref']) return;
  const { s, e } = xlsUtils.decode_range(hoja['!ref']);
  const ultima = Math.min(e.c, MAX_COLUMNAS - 1);
  for (let r = s.r; r <= e.r; r++) {
    hoja['!ref'] = xlsUtils.encode_range({ s: { r, c: s.c }, e: { r, c: ultima } });
    yield [xlsUtils.sheet_to_csv(hoja, { FS: '\t' })];
  }
}

export async function leerDocumento(nombre: string, bytes: Uint8Array): Promise<{ texto: string; recortado: boolean }> {
  const ext = (nombre.split('.').pop() ?? '').toLowerCase();
  let texto = '';
  let recortado = false;
  if (ext === 'pdf') texto = (await leerPdf(bytes)).texto;
  else if (ext === 'txt' || ext === 'csv' || ext === 'md') texto = new TextDecoder().decode(bytes);
  else if (ext === 'docx') texto = partesDeZip(bytes, /^word\/document\.xml$/).map((x) => textoDeXml(x, 'w')).join('\n');
  else if (ext === 'pptx') {
    const slides = partesDeZip(bytes, /^ppt\/slides\/slide\d+\.xml$/);
    const textos = slides.map((x) => textoDeXml(x, 'a'));
    // Diapositivas que son solo fotos: sin este aviso volvería "[Diapositiva 1] [Diapositiva 2]" y nada más.
    if (slides.length && !textos.some(Boolean)) throw new Error('las diapositivas no tienen texto (son solo imágenes)');
    texto = textos.map((t, i) => `[Diapositiva ${i + 1}] ${t}`).join('\n');
  } else if (ext === 'xlsx' || (ext === 'xls' && bytes[0] === 0x50 && bytes[1] === 0x4b)) { // "PK": es un .xlsx, diga lo que diga el nombre
    ({ texto, recortado } = textoDeHojas(await hojasDeXlsx(bytes, 'El Excel')));
  } else if (ext === 'doc') {
    const doc = await new WordExtractor().extract(Buffer.from(bytes)).catch((err: unknown) => { throw new ArchivoDanadoError(err); });
    texto = doc.getBody();
  } else if (ext === 'xls') {
    let libro: WorkBook;
    try {
      libro = leerXls(bytes, { type: 'array' });
    } catch (err) {
      throw new ArchivoDanadoError(err);
    }
    ({ texto, recortado } = textoDeHojas(libro.SheetNames.map((nombre) => ({ nombre, filas: filasDeXls(libro.Sheets[nombre]!) }))));
  } else {
    throw new Error(`No puedo leer el texto de un ".${ext}". Pedí guardarlo en Descargas.`);
  }
  texto = texto.replace(/\u0000/g, '').trim();
  return texto.length > MAX_TEXTO ? { texto: texto.slice(0, MAX_TEXTO), recortado: true } : { texto, recortado };
}

// Una imagen suelta (un link o un aviso que es solo una foto) va al modelo tal cual, con el mismo
// tope que los banners del home.
export const MAX_BYTES_IMAGEN = 1.5 * 1024 * 1024;

export function tipoDeImagen(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

// Un solo punto para leer un documento bajado de UADE (link de un banner o una novedad, sección de
// WebCampus): imagen → la imagen; PDF → texto si se lee, si no imágenes (textoOImagenes); otros
// formatos → su texto. El tipo sale del nombre o, si no tiene extensión conocida, de los primeros bytes.
export async function leerArchivo(nombre: string, bytes: Uint8Array): Promise<PdfLegible & { recortado?: boolean }> {
  const mime = tipoDeImagen(bytes);
  if (mime) {
    const mb = (bytes.length / 1024 / 1024).toFixed(1).replace('.', ',');
    return bytes.length > MAX_BYTES_IMAGEN
      ? { texto: `(Es una imagen de ${mb} MB, más que el tope de 1,5 MB: abrila vos en el link)` }
      : { texto: '(Es una imagen: va para que la leas)', imagenes: [{ mimeType: mime, base64: aBase64(bytes) }] };
  }
  const esPdf = bytes[0] === 0x25 && bytes[1] === 0x50; // "%P"
  if (esPdf || /\.pdf$/i.test(nombre)) {
    const { texto, recortado } = await leerDocumento('archivo.pdf', bytes).catch((err: Error) => { throw new ErrorDeUso(`No pude leer ${nombre}: ${err.message}`, { cause: err }); });
    return { ...(await textoOImagenes(texto, bytes)), ...(recortado ? { recortado } : {}) };
  }
  const candidatos = tipoLegible(nombre) ? [nombre] : bytes[0] === 0x50 && bytes[1] === 0x4b ? ['archivo.xlsx', 'archivo.docx', 'archivo.pptx'] : ['archivo.txt'];
  let ultimo: Error | undefined;
  for (const c of candidatos) {
    try {
      const r = await leerDocumento(c, bytes);
      if (r.texto.trim()) return r.recortado ? r : { texto: r.texto };
    } catch (err) {
      ultimo = err as Error;
    }
  }
  throw new ErrorDeUso(`No pude leer ${nombre}${ultimo ? `: ${ultimo.message}` : ''}.`, { cause: ultimo });
}
