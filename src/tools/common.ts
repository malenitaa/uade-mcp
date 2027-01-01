// Shared helpers for tools: permission check, error handling and Argentine date format.
import { requirePermission, type Permission } from '../auth/permissions.js';
import { NoProcesadoError } from '../sources/webcampus/client.js';
import { PageChangedError } from '../sources/webcampus/parse.js';
import { avisoDeVersion } from '../aviso-version.js';
import { alTaparError, type CopiaUsada } from '../report/contexto.js';
import { reportarError, sinQuery } from '../report/errores.js';
import { untrusted } from '../untrusted.js';

// Only readOnlyHint: the other annotations would repeat defaults and cost tokens on every message.
export const READ_ONLY = { readOnlyHint: true } as const;

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type ToolResult = { content: ToolContent[]; isError?: boolean };

// Una tool puede devolver, además del JSON, imágenes para que el modelo las mire (cronograma de
// inscripción, PDFs escaneados): van como contenido de imagen del MCP, después del texto.
export interface Imagen {
  mimeType: string;
  base64: string;
}
export const CON_IMAGENES = 'imagenes';


const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/;
// Mes y año sin día (el vencimiento de la regularidad): aaaa-mm.
const ISO_MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
// La hora UTC con que la copia local arma `actualizado`, sola o seguida del motivo. Se convierte solo en ese
// campo: en otro, un texto parecido lo escribió un tercero y sale tal cual.
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z(?= \(|$)/;
const actualizadoEnBuenosAires = (v: string) => // UTC-3, sin horario de verano
  v.replace(INSTANTE, (utc) => toArgentineDates(new Date(Date.parse(utc) - 3 * 60 * 60 * 1000).toISOString().slice(0, 16)));

// UADE is an Argentine university: every date shown to the user is dd/mm/aaaa (24 h times; mm/aaaa
// when there is no day).
// Parsers keep ISO internally so dates can be compared; this converts them on the way out.
export function toArgentineDates<T>(value: T): T {
  if (typeof value === 'string') {
    const m = value.match(ISO);
    if (m) return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}` as T;
    const mes = value.match(ISO_MES);
    return (mes ? `${mes[2]}/${mes[1]}` : value) as T;
  }
  if (Array.isArray(value)) return value.map(toArgentineDates) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'actualizado' && typeof v === 'string' ? actualizadoEnBuenosAires(v) : toArgentineDates(v)])) as T;
  }
  return value;
}

// Drops null, undefined, empty strings, empty arrays and empty objects: the agent pays for every
// character of a tool result, and an absent field says the same as an empty one.
export function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact).filter((v) => !isEmpty(v)) as T;
  if (value && typeof value === 'object') {
    const out = Object.entries(value)
      .map(([k, v]) => [k, compact(v)] as const)
      .filter(([, v]) => !isEmpty(v));
    return Object.fromEntries(out) as T;
  }
  return value;
}
function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) ||
    (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);
}

export async function run(
  granted: ReadonlySet<Permission>,
  permission: Permission,
  fn: () => Promise<unknown>,
): Promise<ToolResult> {
  // El aviso de versión nueva se averigua mientras la tool trabaja; nunca falla y tiene su tope de
  // tiempo. Sale en la primera respuesta del día: al principio si es un arreglo de seguridad.
  const aviso = avisoDeVersion();
  const r = await responder(granted, permission, fn);
  const a = await aviso;
  if (a) r.content[a.primero ? 'unshift' : 'push']({ type: 'text', text: a.texto });
  return r;
}

async function responder(
  granted: ReadonlySet<Permission>,
  permission: Permission,
  fn: () => Promise<unknown>,
): Promise<ToolResult> {
  // Se reporta en el momento y no al final: una lectura a la par puede terminar después de la respuesta.
  const tapados: CopiaUsada[] = [];
  const tapar = (c: CopiaUsada) => {
    tapados.push(c);
    if (c.delMcp) void reportarError(c.err, granted);
  };
  try {
    requirePermission(granted, permission);
    const resultado = await alTaparError.run(tapar, fn);
    const imagenes = sacarImagenes(resultado);
    const data = compact(toArgentineDates(resultado));
    const content: ToolContent[] = [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }];
    for (const i of imagenes) content.push({ type: 'image', data: i.base64, mimeType: i.mimeType });
    content.push(...avisosDeCopia(tapados, content));
    return { content };
  } catch (err) {
    // Modo degradado: si UADE cambió una página, se devuelve igual su texto plano, marcado como
    // sin estructura, para que el agente pueda responder mientras se actualiza el parser.
    if (err instanceof PageChangedError && err.texto) {
      void reportarError(err, granted);
      const content: ToolContent[] = [{ type: 'text', text: JSON.stringify({
        aviso: `${err.message} Mientras tanto, abajo va el texto de la página sin procesar: leelo con cuidado y decile al estudiante que la respuesta puede estar incompleta.`,
        modoDegradado: true,
        pagina: err.pagina,
        textoSinEstructura: untrusted(err.pagina, err.texto),
      }) }];
      return { content: [...content, ...avisosDeCopia(tapados, content)] };
    }
    // Si la persona activó los reportes, se avisa al proyecto (sin datos); nunca frena la respuesta.
    void reportarError(err, granted);
    // Error messages are already in Spanish: they are meant to be relayed to the student as is.
    // El error puede salir de una copia vieja ("no está en tu plan"): también va el texto actual.
    const content: ToolContent[] = [{ type: 'text', text: sinQuery((err as Error).message) }];
    return { content: [...content, ...avisosDeCopia(tapados, content)], isError: true };
  }
}

// Lo de arriba (la respuesta o el error) usó una copia guardada porque UADE cambió la página: va también lo que dice ahora, que
// puede traer algo más nuevo (una deuda de ayer). La misma página pedida varias veces va una sola.
// Con cualquier otra falla no hay texto que mostrar: va un aviso por motivo. Los dos llevan la fecha de la
// copia más vieja; el segundo no va si la respuesta ya la dice (`actualizado` o `avisoDeCopia`).
function avisosDeCopia(copias: CopiaUsada[], respuesta: ToolContent[]): ToolContent[] {
  const dicho = respuesta.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  const paginas = new Map<string, string>();
  const motivos = new Map<string, string | null>(); // null: ya está dicho
  for (const { err, motivo, leida } of [...copias].sort((a, b) => a.leida.localeCompare(b.leida))) {
    const fecha = actualizadoEnBuenosAires(leida);
    if (err instanceof PageChangedError && err.texto) {
      const clave = `${err.pagina}\n${err.texto}`;
      if (!paginas.has(clave)) paginas.set(clave, JSON.stringify({
        aviso: `Para lo de arriba se usó una copia guardada de "${err.pagina}", del ${fecha}, porque UADE cambió esa página y el MCP todavía no la sabe leer. Acá va el texto de la página ahora, sin procesar: leelo con cuidado, fijate si trae algo más nuevo que la copia y decile al estudiante de dónde sale cada dato.`,
        modoDegradado: true,
        pagina: err.pagina,
        textoSinEstructura: untrusted(err.pagina, err.texto),
      }));
    } else if (!motivos.has(motivo)) {
      // Las dos frases enteras (src/cache/cache.ts y src/tools/ventanas.ts): la fecha y el motivo sueltos podrían ser de otra cosa.
      // En un JSON, las comillas del motivo van escapadas.
      const yaDicho = [motivo, JSON.stringify(motivo).slice(1, -1)].some((m) => ['copia guardada, ', ''].some((x) => dicho.includes(`${fecha} (${x}no se pudo actualizar: ${m})`)));
      motivos.set(motivo, yaDicho ? null : `Para lo de arriba se usó una copia guardada el ${fecha}, que puede estar desactualizada. No se pudo actualizar: ${motivo}. Decíselo al estudiante.${err instanceof NoProcesadoError ? ` ${err.message}` : ''}`);
    }
  }
  return [...paginas.values(), ...motivos.values()].flatMap((text) => (text ? [{ type: 'text' as const, text }] : []));
}

// Saca (y devuelve) las imágenes de un resultado, para mandarlas como contenido aparte.
function sacarImagenes(resultado: unknown): Imagen[] {
  if (!resultado || typeof resultado !== 'object' || Array.isArray(resultado)) return [];
  const r = resultado as Record<string, unknown>;
  const xs = r[CON_IMAGENES];
  if (!Array.isArray(xs)) return [];
  delete r[CON_IMAGENES];
  return xs.filter((i): i is Imagen => !!i && typeof i === 'object' && typeof (i as Imagen).base64 === 'string' && typeof (i as Imagen).mimeType === 'string');
}
