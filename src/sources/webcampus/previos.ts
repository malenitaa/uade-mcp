// Cronograma de exámenes previos: WebCampus lo publica como un Excel adjunto a una novedad
// ("Exámenes Previos (noviembre - diciembre)…" → /DocsDownload/Novedades/<id>_<n>_previos….xlsx).
import * as cheerio from 'cheerio';
import { Unzip, UnzipInflate } from 'fflate';
import readXlsxFile, { type SheetData } from 'read-excel-file/node';
import { ArchivoDanadoError } from '../docs/danado.js';
import { coincideNombre } from './nombres.js';
import { parseFecha } from './parse.js';
import { MATERIA } from '../../codigos.js';

export interface ExamenPrevio {
  sede: string;
  codigo: string;
  materia: string;
  fecha: string | null; // ISO
  fechaTexto?: string; // lo que decía la celda, si no se entendió como fecha ("A confirmar")
  hora: string | null;
  aula: string | null;
  clase: string | null;
  docentes: string[];
}

// Una celda de Excel como texto. La librería da las fechas en UTC: se leen en UTC para que la zona horaria
// de la compu no las corra de día. Una celda que es solo una hora viene como el 30/12/1899.
export function textoDeCelda(v: unknown): string {
  if (!(v instanceof Date) || isNaN(v.getTime())) return String(v ?? '');
  const iso = new Date(Math.round(v.getTime() / 60_000) * 60_000).toISOString();
  const hora = iso.slice(11, 16);
  if (v.getTime() < Date.UTC(1899, 11, 31)) return hora;
  const dia = iso.slice(0, 10).split('-').reverse().join('/');
  return hora === '00:00' ? dia : `${dia} ${hora}`;
}

const clean = (v: unknown): string => textoDeCelda(v).replace(/\s+/g, ' ').trim();
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

// Links a novedades (para buscar la de exámenes previos).
export function parseLinksNovedades(html: string): string[] {
  const $ = cheerio.load(html);
  const ids = $('a[href*="Novedades.aspx?Id="]')
    .map((_, a) => ($(a).attr('href') ?? '').match(/Id=(\d+)/)?.[1])
    .get()
    .filter(Boolean);
  return [...new Set(ids)];
}

// El cuerpo de la novedad, sin el recuadro que lista las demás.
const cuerpo = ($: cheerio.CheerioAPI) => {
  const panel = $('[id$="Pnl_Novedad"]');
  return panel.length ? panel : $('body');
};

// Adjuntos .xlsx de una novedad cuyo título o link hable de "previos".
export function parseAdjuntosPrevios(html: string): string[] {
  const $ = cheerio.load(html);
  const novedad = cuerpo($);
  const dePrevios = /EXAMENES PREVIOS/.test(norm(clean(novedad.find('h1, h2, h3, h4').text())));
  const paths = novedad.find('a[href*="/DocsDownload/"]')
    .filter((_, a) => dePrevios || /previo/i.test(($(a).attr('href') ?? '') + $(a).text()))
    .map((_, a) => new URL($(a).attr('href')!, 'https://www.webcampus.uade.edu.ar').pathname)
    .get()
    .filter((p) => /^\/DocsDownload\/Novedades\/[\w.-]+\.xlsx?$/i.test(p));
  return [...new Set(paths)];
}

export const parseAdjuntoPrevios = (html: string): string | null => parseAdjuntosPrevios(html)[0] ?? null;

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

// "Actualizado al 18 de diciembre", como lo escribe UADE en la novedad. Suele venir sin año.
export interface Actualizado {
  mesDia: string; // mm-dd
  anio: number | null;
}
export function parseActualizado(html: string): Actualizado | null {
  const $ = cheerio.load(html);
  const m = norm(clean(cuerpo($).text())).match(new RegExp(`ACTUALIZADO AL (\\d{1,2}) DE (${MESES.join('|')})(?: DEL? (\\d{4}))?`));
  if (!m) return null;
  const mes = MESES.indexOf(m[2]!) + 1;
  return { mesDia: `${String(mes).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`, anio: m[3] ? Number(m[3]) : null };
}

function fecha(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return parseFecha(clean(v));
}

export const MAX_DESCOMPRIMIDO = 60 * 1024 * 1024;

// Un cronograma real tiene unas miles de filas y diez columnas: los topes le quedan muy lejos.
export const TOPES_EXCEL = { bytes: MAX_DESCOMPRIMIDO, hojas: 1000, celdas: 5_000_000, texto: 10_000_000 };

const ETIQUETA = /<(?:[^\s<>:/]+:)?(row|c|sheet)(?=[\s/>])/g;
const ATRIBUTOS = /^(?:\s+[^\s<>=/"']+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?$/;
const POSICION = /[\s:]r\s*=\s*["']([^"']*)/g;

// Hojas y celdas de un XML de Excel. Las celdas se cuentan como grilla, con las vacías, que es como las
// entrega la librería. Si una posición no se entiende, el archivo no se abre.
function medirXml(xml: string): { hojas: number; celdas: number } {
  const conCeldas = xml.includes('sheetData');
  let hojas = 0, filas = 0, filasConDatos = 0, columnas = 0;
  ETIQUETA.lastIndex = 0;
  for (let m = ETIQUETA.exec(xml); m; m = ETIQUETA.exec(xml)) {
    if (m[1] === 'sheet') { hojas++; continue; }
    if (!conCeldas) continue;
    const fin = xml.indexOf('>', ETIQUETA.lastIndex);
    const atributos = xml.slice(ETIQUETA.lastIndex, fin);
    if (fin < 0 || !ATRIBUTOS.test(atributos)) throw new Error('etiqueta inválida');
    ETIQUETA.lastIndex = fin;
    const vacia = xml[fin - 1] === '/' || xml.startsWith('</', fin + 1);
    for (const [, r] of atributos.matchAll(POSICION)) {
      const p = /^([A-Z]{0,3})(\d{1,7})$/.exec(r!);
      if (!p) throw new Error('posición inválida');
      const fila = Number(p[2]);
      filas = Math.max(filas, fila);
      if (m[1] === 'row' || vacia) continue;
      filasConDatos = Math.max(filasConDatos, fila);
      columnas = Math.max(columnas, [...p[1]!].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0));
    }
  }
  return { hojas, celdas: filas + filasConDatos * columnas };
}

// Un .xlsx es un zip: antes de abrirlo se descomprime contando los bytes REALES (los tamaños que
// declara el zip se pueden falsear), y se corta si pasa el tope: un "zip bomb" no agota la memoria.
// Lo mismo con las hojas y las celdas.
export function assertXlsxRazonable(bytes: Uint8Array, que = 'El Excel de exámenes previos', topes = TOPES_EXCEL): void {
  let total = 0;
  let archivos = 0;
  let hojas = 0;
  let celdas = 0;
  const unzip = new Unzip((file) => {
    archivos++;
    const trozos: Uint8Array[] = [];
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      total += chunk.length;
      if (total > topes.bytes) throw new Error('demasiado grande');
      if (!file.name.endsWith('.xml')) return;
      trozos.push(chunk);
      if (!final) return;
      const m = medirXml(Buffer.concat(trozos).toString('latin1')); // etiquetas y posiciones son ASCII
      hojas += m.hojas;
      celdas += m.celdas;
      if (hojas > topes.hojas || celdas > topes.celdas) throw new Error('demasiado grande');
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
    if (!archivos) throw new Error('vacío');
  } catch {
    throw new Error(`${que} no es válido o es sospechosamente grande; no se abrió.`);
  }
}

// Todas las hojas de un .xlsx, con los topes ya controlados.
export async function hojasDeXlsx(bytes: Uint8Array, que?: string, topes = TOPES_EXCEL): Promise<{ nombre: string; filas: SheetData }[]> {
  assertXlsxRazonable(bytes, que, topes);
  // Siempre Buffer: a read-excel-file un string le indica una ruta de archivo.
  const hojas = await readXlsxFile(Buffer.from(bytes)).catch((err: unknown) => { throw new ArchivoDanadoError(err); });
  // Una hoja que es solo un gráfico viene sin datos.
  return hojas.map((h) => ({ nombre: h.sheet, filas: h.data ?? [] }));
}

export async function parsePreviosXlsx(bytes: Uint8Array, topes = TOPES_EXCEL): Promise<ExamenPrevio[]> {
  const hojas = await hojasDeXlsx(bytes, undefined, topes);
  // Error y no recorte: a un cronograma cortado le faltarían exámenes sin que se note.
  let texto = 0;
  for (const { filas } of hojas) for (const fila of filas) for (const c of fila) if (typeof c === 'string') texto += c.length;
  if (texto > topes.texto) throw new Error('El Excel de exámenes previos es más grande de lo que se puede leer entero; no se leyó, para no mostrar un cronograma incompleto. Está en las novedades de WebCampus.');
  const tablas = hojas.map(({ filas }) => examenesDeHoja(filas)).filter((t) => t !== null);
  if (!tablas.length) throw new Error('El Excel de exámenes previos no tiene el formato esperado (no encontré MATERIA y FECHA).');
  return tablas.flat();
}

// Los exámenes de una hoja; null si no tiene la tabla.
function examenesDeHoja(rows: SheetData): ExamenPrevio[] | null {
  const hdrIdx = rows.findIndex((r) => {
    const cells = r.map((c) => norm(clean(c)));
    return cells.includes('MATERIA') && cells.includes('FECHA');
  });
  if (hdrIdx < 0) return null;
  const headers = rows[hdrIdx]!.map((c) => norm(clean(c)));
  const col = (...names: string[]) => headers.findIndex((h) => names.some((n) => h.startsWith(n)));
  const c = { sede: col('SEDE'), codigo: col('CODIGO'), materia: col('MATERIA'), fecha: col('FECHA'), hora: col('HORA'), aula: col('AULA'), clase: col('CLASE'), docentes: col('DOCENTE') };

  const out: ExamenPrevio[] = [];
  for (const r of rows.slice(hdrIdx + 1)) {
    const get = (i: number) => (i >= 0 ? clean(r[i]) : '');
    if (!get(c.materia)) continue;
    const docentes = get(c.docentes);
    const dia = c.fecha >= 0 ? fecha(r[c.fecha]) : null;
    out.push({
      sede: get(c.sede),
      codigo: get(c.codigo),
      materia: get(c.materia),
      fecha: dia,
      ...(!dia && get(c.fecha) ? { fechaTexto: get(c.fecha) } : {}),
      hora: get(c.hora).replace(/\s*-\s*$/, '') || null,
      aula: get(c.aula) || null,
      clase: get(c.clase) || null,
      docentes: !docentes || /^a confirmar\.?$/i.test(docentes) ? [] : docentes.split(';').map((d) => d.trim()).filter(Boolean),
    });
  }
  return out;
}

// Coincide por código (con o sin prefijo de variante, "V1.1.083" ~ "1.1.083") o por nombre:
// todas las palabras de la consulta tienen que estar en el nombre, sin importar artículos,
// tildes ni el orden ("gestión de las personas" ~ "Gestión de Personas en Organizaciones…"),
// con la misma regla que el programa y las clases de consulta (nombres.ts).
export function coincide(e: ExamenPrevio, consulta: string): boolean {
  const q = consulta.trim();
  if (MATERIA.test(q.toUpperCase())) return e.codigo.replace(/^[A-Z]/i, '') === q.replace(/^[A-Z]/i, '');
  return coincideNombre(e.materia, q) !== null;
}

// Un Excel de previos publicado. Puede haber varios a la vez: el llamado en curso y el que viene, uno
// por sede, o una versión corregida de otro.
export interface Cronograma {
  archivo: string;
  desde: string | null; // primera y última mesa, ISO
  hasta: string | null;
  actualizadoAl: string | null; // ISO
  examenes: ExamenPrevio[];
}

export function cronograma(path: string, examenes: ExamenPrevio[], actualizado: Actualizado | null): Cronograma {
  const fechas = examenes.map((e) => e.fecha).filter((f) => f !== null).sort();
  const hasta = fechas.at(-1) ?? null;
  // Sin año, es la última vez que pasó ese día antes de la última mesa.
  const anio = actualizado?.anio ?? (actualizado && hasta ? Number(hasta.slice(0, 4)) - (actualizado.mesDia > hasta.slice(5) ? 1 : 0) : null);
  return {
    archivo: path.split('/').pop()!,
    desde: fechas[0] ?? null,
    hasta,
    actualizadoAl: anio ? `${anio}-${actualizado!.mesDia}` : null,
    examenes,
  };
}

// El llamado (año y bimestre: febrero-marzo, abril-mayo… noviembre-diciembre) de la mayoría de las mesas.
function llamado(c: Cronograma): string | undefined {
  const cuenta = new Map<string, number>();
  for (const { fecha: f } of c.examenes) {
    if (!f) continue;
    const mes = Number(f.slice(5, 7));
    const k = `${f.slice(0, 4)}/${mes >= 11 ? 6 : Math.floor(mes / 2)}`;
    cuenta.set(k, (cuenta.get(k) ?? 0) + 1);
  }
  return [...cuenta].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// Dos versiones de un cronograma: mismo llamado y más de la mitad de las mesas en común. La mesa se
// reconoce por la clase y no por la fecha, que es lo que una corrección suele cambiar. Dos Excel del
// mismo llamado sin mesas en común (uno por sede) no son versiones.
function mismoCronograma(a: Cronograma, b: Cronograma): boolean {
  if (llamado(a) !== llamado(b)) return false;
  const mesas = (c: Cronograma) => new Set(c.examenes.map((e) => `${e.codigo}|${e.clase ?? e.sede}`));
  const [x, y] = [mesas(a), mesas(b)];
  return [...x].filter((m) => y.has(m)).length * 2 > Math.max(x.size, y.size);
}

// Saca las versiones viejas de un mismo cronograma. Cuál es más nueva lo dice la fecha que publica UADE
// ("Actualizado al…"); si falta o es la misma no se elige: quedan las dos, sin repetir las mesas iguales.
export function vigentes(todos: Cronograma[]): { cronogramas: Cronograma[]; avisos: string[] } {
  const avisos: string[] = [];
  const quedan: Cronograma[] = [];
  const nuevosPrimero = [...todos].sort((a, b) => (b.actualizadoAl ?? '').localeCompare(a.actualizadoAl ?? ''));
  for (const c of nuevosPrimero) {
    const versiones = quedan.filter((q) => mismoCronograma(q, c));
    if (versiones.some((v) => v.actualizadoAl && c.actualizadoAl && v.actualizadoAl > c.actualizadoAl)) continue;
    if (versiones.length) avisos.push(`${[...versiones, c].map((v) => v.archivo).join(' y ')} parecen versiones del mismo cronograma y UADE no dice cuál es más nueva: si una mesa sale con datos distintos en cada una, confirmala en WebCampus.`);
    quedan.push(c);
  }
  const vistas = new Set<string>();
  const cronogramas = quedan
    .sort((a, b) => (a.desde ?? '').localeCompare(b.desde ?? ''))
    .map((c) => ({ ...c, examenes: c.examenes.filter((e) => {
      const k = JSON.stringify(e);
      return !vistas.has(k) && vistas.add(k);
    }) }));
  return { cronogramas, avisos };
}
