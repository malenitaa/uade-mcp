// Ventanas de inscripción tal como están ahora, para las tools que las usan. "Abierta" se lee del
// sitio y se guarda: la copia vale hasta la próxima fecha de apertura o cierre (ahí se vuelve a
// pedir, porque una ventana recién abierta trae además su link a PIA). Si no se puede releer, se usa
// la copia: abierta o cerrada sale de las fechas y la respuesta dice de cuándo es.
import { cache, TTL } from '../cache/cache.js';
import type { Inscripciones, VentanaInscripcion } from '../sources/inscripciones/index.js';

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

// Cuánto vale una lectura hecha en `leido`: hasta la próxima apertura o cierre.
export function hastaLaProximaFecha(ventanas: VentanaInscripcion[], leido: number): number {
  const proximas = ventanas.flatMap((v) => Object.values(fechas(v))).filter((t): t is number => t !== null && t > leido);
  return Math.min(...proximas) - leido; // sin fechas por delante: Infinity, y vale el plazo de siempre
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

export async function leerVentanas(insc: Pick<Inscripciones, 'ventanas'>): Promise<{ ventanas: VentanaInscripcion[]; actualizado: string; aviso?: string }> {
  const r = await cache.get('ventanas', TTL.corto, () => insc.ventanas(), hastaLaProximaFecha);
  const leido = Date.parse(r.actualizado.split(' ')[0]!);
  return {
    ventanas: r.value.map((v) => ventanaAhora(v, leido, Date.now())),
    actualizado: r.actualizado,
    aviso: avisoDeCopia('las ventanas de inscripción salen', r.actualizado),
  };
}
