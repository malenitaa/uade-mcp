// Ventanas de inscripción tal como están ahora, para las tools que las usan. "Abierta" se lee del
// sitio y se guarda: la copia vale hasta la próxima fecha de apertura o cierre (ahí se vuelve a
// pedir, porque una ventana recién abierta trae además su link a PIA). Si no se puede releer, se usa
// la copia: abierta o cerrada sale de las fechas y la respuesta dice de cuándo es. Si lo leído
// contradice a las fechas, la copia vale un minuto y la respuesta lo avisa.
import { cache, TTL } from '../cache/cache.js';
import type { Inscripciones, VentanaInscripcion } from '../sources/inscripciones/index.js';
import { toArgentineDates } from './common.js';

// `desde` y `hasta` vienen sin zona y son hora de Argentina (UTC-3 todo el año), esté donde esté la
// compu. Sin hora: `desde` es el comienzo de ese día y `hasta`, el final.
const HORA = 60 * 60 * 1000;
function instante(fecha: string | null, finDelDia: boolean): number | null {
  if (!fecha) return null;
  const conHora = fecha.length > 10;
  const t = Date.parse(`${conHora ? fecha : `${fecha}T00:00`}:00-03:00`);
  return Number.isNaN(t) ? null : t + (finDelDia && !conHora ? 24 * HORA : 0);
}
const fechas = (v: VentanaInscripcion): { desde: number | null; hasta: number | null } => ({ desde: instante(v.desde, false), hasta: instante(v.hasta, true) });
const cruzo = (t: number | null, leido: number, ahora: number): boolean => t !== null && leido < t && t <= ahora;

// Lo que dicen las fechas, si alcanza para contradecir a la página: abierta, solo con las dos; cerrada,
// con una sola (todavía no abrió o ya cerró).
type SegunFechas = 'abierta' | 'todavía no' | 'ya cerró' | null;
function segunFechas(v: VentanaInscripcion, ahora: number): SegunFechas {
  const { desde, hasta } = fechas(v);
  if (desde !== null && ahora < desde) return 'todavía no';
  if (hasta !== null && hasta <= ahora) return 'ya cerró';
  return desde !== null && hasta !== null ? 'abierta' : null;
}
function seContradice(v: VentanaInscripcion, ahora: number): boolean {
  const s = segunFechas(v, ahora);
  return s !== null && v.abierta !== (s === 'abierta');
}

// A la hora justa el sitio puede tardar en ponerse al día, o el reloj de la compu estar adelantado: esa
// lectura no se puede dar por buena tres horas (#190).
const CONTRADICTORIA = 60 * 1000;

// Cuánto vale una lectura hecha en `leido`: hasta la próxima apertura o cierre, y no más de un minuto si contradice a las fechas.
export function hastaLaProximaFecha(ventanas: VentanaInscripcion[], leido: number): number {
  const proximas = ventanas.flatMap((v) => Object.values(fechas(v))).filter((t): t is number => t !== null && t > leido);
  const tope = ventanas.some((v) => seContradice(v, leido)) ? CONTRADICTORIA : Infinity;
  return Math.min(Math.min(...proximas) - leido, tope); // sin fechas por delante ni contradicción: Infinity, y vale el plazo de siempre
}

// La ventana como está en `ahora`, a partir de una lectura hecha en `leido`. Si desde entonces abrió
// o cerró, vale lo que dicen las fechas; si no (o si no tiene fechas legibles), lo que decía la página.
export function ventanaAhora(v: VentanaInscripcion, leido: number, ahora: number): VentanaInscripcion {
  const { desde, hasta } = fechas(v);
  if (!cruzo(desde, leido, ahora) && !cruzo(hasta, leido, ahora)) return v;
  return { ...v, abierta: (desde === null || desde <= ahora) && (hasta === null || ahora < hasta) };
}

// Si `actualizado` es de una copia que no se pudo actualizar, el aviso para la respuesta, con la
// fecha de la copia en hora de Argentina.
export function avisoDeCopia(que: string, actualizado: string): string | undefined {
  const m = actualizado.match(/^(\S+) \(copia guardada, (.+)\)$/);
  if (!m) return undefined;
  const [, a, mes, d, h] = new Date(Date.parse(m[1]!) - 3 * HORA).toISOString().match(/^(\d+)-(\d+)-(\d+)T(\d+:\d+)/)!;
  return `Atención: ${que} de una copia guardada el ${d}/${mes}/${a} ${h} (${m[2]}).`;
}

// Lo que una tool arma con una copia que no se pudo actualizar lo dice, con la fecha de la copia:
// en la respuesta y también si termina en error ("no hay ninguna ventana abierta" según esa copia).
// Va en avisoDeCopia: `aviso` queda para la marca de texto ajeno (UNTRUSTED_NOTE).
export const conAvisos = async (fn: (avisos: Set<string>) => Promise<string | object>): Promise<string | object> => {
  const avisos = new Set<string>();
  let r: string | object;
  try {
    r = await fn(avisos);
  } catch (err) {
    if (avisos.size && err instanceof Error) err.message = [err.message, ...avisos].join(' ');
    throw err;
  }
  if (!avisos.size) return r;
  return typeof r === 'string' ? [r, ...avisos].join('\n') : { ...r, avisoDeCopia: [...avisos].join(' ') };
};
export const leido = <V>(avisos: Set<string>, que: string, r: { value: V; actualizado: string }): V => {
  const aviso = avisoDeCopia(que, r.actualizado);
  if (aviso) avisos.add(aviso);
  return r.value;
};

function avisoDeContradiccion(v: VentanaInscripcion, ahora: number): string | undefined {
  if (!seContradice(v, ahora)) return undefined;
  const s = segunFechas(v, ahora);
  const que = s === 'abierta' ? `abre el ${toArgentineDates(v.desde)}: ya debería estar abierta`
    : s === 'ya cerró' ? `cierra el ${toArgentineDates(v.hasta)}: ya debería estar cerrada`
    : `abre el ${toArgentineDates(v.desde)}: todavía no debería estar abierta`;
  return `Atención: "${v.nombre}" figura ${v.abierta ? 'abierta' : 'cerrada'} en el sitio, pero por la fecha publicada ${que}. Puede ser que el sitio todavía no se haya actualizado: volvé a consultar en un minuto.`;
}

export async function leerVentanas(insc: Pick<Inscripciones, 'ventanas'>): Promise<{ ventanas: VentanaInscripcion[]; actualizado: string; aviso?: string }> {
  const r = await cache.get('ventanas', TTL.corto, () => insc.ventanas(), hastaLaProximaFecha);
  const leido = Date.parse(r.actualizado.split(' ')[0]!);
  const ahora = Date.now();
  const ventanas = r.value.map((v) => ventanaAhora(v, leido, ahora));
  const avisos = [avisoDeCopia('las ventanas de inscripción salen', r.actualizado), ...ventanas.map((v) => avisoDeContradiccion(v, ahora))].filter((a) => a !== undefined);
  return {
    ventanas,
    actualizado: r.actualizado,
    aviso: avisos.length ? avisos.join(' ') : undefined,
  };
}
