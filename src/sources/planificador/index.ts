// Planificador de cursada: dadas las clases ofertadas de varias materias, arma las combinaciones
// (una clase por materia) que no se solapan en día y horario, y las ordena por comodidad: menos
// días de cursada, menos huecos entre clases y menos sedes distintas. Puro, sin red: la oferta la
// trae WebCampus y acá solo se combina. PIA permite hasta seis materias por inscripción.
import type { ClaseOfertada } from '../webcampus/parse.js';

export const MAX_MATERIAS = 6;
// Tope de tiempo: 2 s para armar la semana, porque mientras calcula el servidor no contesta otra cosa.
// Se corta por cantidad de pruebas y no por reloj, para que el mismo pedido dé siempre lo mismo. Medido
// el 27/12/2026 en una notebook: 6 materias de 18 clases, 0,4 s en el peor de 360 casos y ninguno
// cortado (hasta 154.012 pruebas); 6 de 40 clases, a veces se corta y tarda hasta 0,7 s.
const MAX_COMBINACIONES_EXPLORADAS = 300_000;
const DIAS = ['L', 'M', 'MI', 'J', 'V', 'S', 'D'];

export interface Filtros {
  turnos?: string[]; // MAÑANA, TARDE, NOCHE, ONLINE…
  dias?: string[]; // L, M, MI, J, V, S
  sedes?: string[];
}

export interface Combinacion {
  clases: ClaseOfertada[];
  diasDeCursada: string[];
  sedes: string[];
  horasHueco: number; // suma de huecos entre clases del mismo día, en horas
  puntaje: number; // menor es mejor
}

export interface Resultado {
  combinaciones: Combinacion[];
  exploradas: number;
  truncado: boolean;
  // Materias sin ninguna clase que pase los filtros (no entran en las combinaciones).
  sinClases: string[];
  // Cuando no hay ninguna combinación completa: pares de materias cuyas clases chocan siempre o, si
  // de a dos entran todas, una frase que lo dice y con qué se destraba.
  conflictos: string[];
}

const minutos = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function rangoHorario(c: ClaseOfertada): [number, number] | null {
  const m = c.horario?.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
  return m ? [minutos(m[1]!), minutos(m[2]!)] : null;
}

const fechasSolapan = (a: ClaseOfertada, b: ClaseOfertada): boolean => {
  if (!a.desde || !a.hasta || !b.desde || !b.hasta) return true; // sin fechas, se asume que sí
  return a.desde <= b.hasta && b.desde <= a.hasta;
};

// Dos clases chocan si comparten algún día, sus horarios se pisan y sus cursadas coinciden en el tiempo.
// Las clases sin horario (online asincrónico) nunca chocan.
export function solapan(a: ClaseOfertada, b: ClaseOfertada): boolean {
  const ra = rangoHorario(a);
  const rb = rangoHorario(b);
  if (!ra || !rb) return false;
  if (!a.dias.some((d) => b.dias.includes(d))) return false;
  if (!fechasSolapan(a, b)) return false;
  return ra[0] < rb[1] && rb[0] < ra[1];
}

const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

// Los cursos intensivos (Campus Costa Argentina, en verano) no se mezclan con la cursada semanal:
// solo entran si se piden por turno (INTENSIVO) o por sede (Pinamar / Costa).
// Mañana, tarde o noche según la hora de inicio; null si la clase no tiene horario.
export function turnoPorHora(c: ClaseOfertada): 'MAÑANA' | 'TARDE' | 'NOCHE' | null {
  const r = rangoHorario(c);
  if (!r) return null;
  return r[0] < 13 * 60 ? 'MAÑANA' : r[0] < 18 * 60 ? 'TARDE' : 'NOCHE';
}

export function esIntensivo(c: ClaseOfertada): boolean {
  return /INTENSIV/.test(norm(c.turno)) || /PINAMAR|COSTA/.test(norm(c.sede));
}

export function pasaFiltros(c: ClaseOfertada, f: Filtros): boolean {
  const pideIntensivo = f.turnos?.some((t) => /INTENSIV/.test(norm(t))) || f.sedes?.some((s) => /PINAMAR|COSTA/.test(norm(s)));
  if (esIntensivo(c) && !pideIntensivo) return false;
  if (f.turnos?.length && !f.turnos.some((t) => norm(c.turno).includes(norm(t)))) {
    // WebCampus clasifica las clases online con turno "ONLINE": pedir "noche" tiene que incluir la
    // online de 18:30. Pasa por su horario; sin horario (asincrónica), pasa cualquier turno pedido.
    const th = /ONLINE|VIRTUAL/.test(norm(c.turno)) ? turnoPorHora(c) : 'NO';
    if (th === 'NO' || (th !== null && !f.turnos.some((t) => norm(t) === norm(th)))) return false;
  }
  if (f.sedes?.length && !f.sedes.some((s) => norm(c.sede).includes(norm(s)))) return false;
  if (f.dias?.length) {
    const permitidos = new Set(f.dias.map(norm));
    if (c.dias.some((d) => !permitidos.has(norm(d)))) return false;
  }
  return true;
}

// Las clases de una materia en un turno, con el mismo criterio que usa el planificador. Si no queda
// ninguna se dice con palabras (una lista vacía no llega a la respuesta) y en qué turnos sí hay.
export function ofertaEnTurno(codigo: string, clases: ClaseOfertada[], turno?: string): { clases: ClaseOfertada[]; sinClases?: string; intensivos?: string } {
  if (!clases.length) return { clases, sinClases: `${codigo} figura en la programación, pero no tiene clases publicadas en ningún turno.` };
  if (!turno) return { clases };
  const enTurno = clases.filter((c) => pasaFiltros(c, { turnos: [turno] }));
  const nombreDelTurno = (c: ClaseOfertada): string => {
    const hora = /ONLINE|VIRTUAL/.test(norm(c.turno)) && turnoPorHora(c);
    return c.turno.toLowerCase() + (hora ? ` (${hora.toLowerCase()})` : '');
  };
  const intensivos = clases.filter(esIntensivo);
  // Los intensivos van en su propia frase: nombrar acá su turno ("noche", en Costa) contradiría el "no hay".
  const semanales = clases.filter((c) => !esIntensivo(c));
  const turnos = semanales.length ? [...new Set(semanales.map(nombreDelTurno))] : ['intensivo'];
  return {
    clases: enTurno,
    ...(!enTurno.length && { sinClases: `No hay clases de ${codigo} en el turno ${turno.toLowerCase()}. Sí hay en: ${turnos.join(', ')}.` }),
    ...(intensivos.length && { intensivos: `También se dicta como intensivo de verano en ${[...new Set(intensivos.map((c) => c.sede))].join(', ')}: para ver esas clases, pedí la materia sin turno.` }),
  };
}

function evaluar(clases: ClaseOfertada[]): Omit<Combinacion, 'clases'> {
  const porDia = new Map<string, [number, number][]>();
  for (const c of clases) {
    const r = rangoHorario(c);
    if (!r) continue;
    for (const d of c.dias) porDia.set(d, [...(porDia.get(d) ?? []), r]);
  }
  let huecos = 0;
  for (const rangos of porDia.values()) {
    rangos.sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < rangos.length; i++) huecos += Math.max(0, rangos[i]![0] - rangos[i - 1]![1]);
  }
  const diasDeCursada = [...porDia.keys()].sort((a, b) => DIAS.indexOf(a) - DIAS.indexOf(b));
  const sedes = [...new Set(clases.map((c) => c.sede))].sort();
  const horasHueco = Math.round((huecos / 60) * 10) / 10;
  return { diasDeCursada, sedes, horasHueco, puntaje: puntaje(diasDeCursada.length, horasHueco, sedes.length) };
}

// Un día más de cursada pesa como 3 h de hueco; una sede más, como 2 h.
const puntaje = (dias: number, horasHueco: number, sedes: number): number => dias * 3 + horasHueco + (sedes - 1) * 2;

type Choques = Map<ClaseOfertada, Set<ClaseOfertada>>;

// Lo que queda por elegir después de tomar una clase de un grupo; null si a alguna materia no le queda ninguna.
function sinLasQueChocan(quedan: ClaseOfertada[][], grupo: ClaseOfertada[], c: ClaseOfertada, choques: Choques): ClaseOfertada[][] | null {
  const no = choques.get(c)!;
  const siguen = quedan.filter((g) => g !== grupo).map((g) => g.filter((x) => !no.has(x)));
  return siguen.every((g) => g.length) ? siguen : null;
}

// Se elige primero para la materia con menos opciones: descarta antes.
const conMenosOpciones = (grupos: ClaseOfertada[][]): ClaseOfertada[] => grupos.reduce((a, b) => (b.length < a.length ? b : a));

// ¿Hay al menos una semana con una clase de cada grupo? Corta en la primera; null si llegó al tope sin saberlo.
function hayAlguna(grupos: ClaseOfertada[][], choques: Choques, tope: number): boolean | null {
  let exploradas = 0;
  const rec = (quedan: ClaseOfertada[][]): boolean => {
    if (!quedan.length) return true;
    const g = conMenosOpciones(quedan);
    return g.some((c) => {
      if (++exploradas > tope) return false;
      const siguen = sinLasQueChocan(quedan, g, c, choques);
      return siguen !== null && rec(siguen);
    });
  };
  return rec(grupos) || (exploradas > tope ? null : false);
}

// Las materias entran de a dos pero no todas juntas: qué se puede sacar para que el resto entre.
function porQueNoHaySemana(grupos: ClaseOfertada[][], sinFiltrar: ClaseOfertada[][], choques: Choques, tope: number): string {
  const sinCadaUna = grupos.map((g) => ({ g, entran: hayAlguna(grupos.filter((x) => x !== g), choques, tope) }));
  const sobran = sinCadaUna.filter((x) => x.entran).map((x) => nombre(x.g[0]!)).sort();
  return `No hay ninguna semana posible con las ${grupos.length} materias juntas, aunque de a dos entran.` +
    (sobran.length ? ` Entran las demás si sacás una de estas: ${sobran.join(', ')}.` : sinCadaUna.every((x) => x.entran === false) ? ' No alcanza con sacar una sola.' : '') +
    (hayAlguna(sinFiltrar, choques, tope) ? ' Sin los filtros que pediste entran todas.' : '');
}

const nombre = (c: ClaseOfertada): string => `${c.materia} (${c.codigo})`;

// Las semanas que se guardan de cada combinación de sedes: el máximo que muestra una tool (maxResults).
const MAX_POR_SEDES = 10;

// Los subconjuntos de hasta `maximo` elementos, de menos a más (el vacío, primero).
function subconjuntos(xs: string[], maximo = xs.length): string[][] {
  let todos: string[][] = [[]];
  for (const x of xs) todos = [...todos, ...todos.filter((t) => t.length < maximo).map((t) => [...t, x])];
  return todos.sort((a, b) => a.length - b.length);
}

// Las mejores semanas que usan exactamente esas sedes. Prueba conjuntos de días de menos a más y frena
// cuando los que siguen, aun sin huecos, no le ganan a lo que ya hay. Dentro de cada uno abandona el
// camino que no puede mejorar: una clase que falta tapa, como mucho, tantas horas de hueco como dura.
function mejoresSemanas(grupos: ClaseOfertada[][], sedes: string[], choques: Choques, corte: number, tope: number): { mejores: Combinacion[]; exploradas: number; truncado: boolean } {
  const mejores: Combinacion[] = [];
  let exploradas = 0;
  let truncado = false;
  const datos = new Map(grupos.flat().map((c) => {
    const r = rangoHorario(c);
    return [c, { dias: r ? c.dias : [], horas: r ? ((r[1] - r[0]) / 60) * c.dias.length : 0 }];
  }));
  // Lo que hay que mejorar para entrar.
  const limite = (): number => (mejores.length < MAX_POR_SEDES ? corte : Math.min(corte, mejores.at(-1)!.puntaje));
  const actual: ClaseOfertada[] = [];
  const rec = (quedan: ClaseOfertada[][], dias: number, sinHuecos: number): void => {
    const e = evaluar(actual);
    if (!quedan.length) {
      // Con menos sedes o menos días, ya salió (o va a salir) en su propia búsqueda.
      if (e.sedes.length < sedes.length || e.diasDeCursada.length < dias || e.puntaje >= limite()) return;
      mejores.push({ clases: [...actual], ...e });
      mejores.sort((a, b) => a.puntaje - b.puntaje).splice(MAX_POR_SEDES);
      return;
    }
    const tapan = quedan.reduce((n, g) => n + Math.max(...g.map((c) => datos.get(c)!.horas)), 0);
    if (sinHuecos + e.horasHueco - tapan - 0.1 >= limite()) return; // 0,1: el redondeo de horasHueco
    const g = conMenosOpciones(quedan);
    for (const c of g) {
      if (truncado) return;
      if (++exploradas > tope) { truncado = true; return; }
      const siguen = sinLasQueChocan(quedan, g, c, choques);
      if (!siguen) continue;
      actual.push(c);
      rec(siguen, dias, sinHuecos);
      actual.pop();
    }
  };
  for (const dias of subconjuntos([...new Set([...datos.values()].flatMap((d) => d.dias))])) {
    const sinHuecos = puntaje(dias.length, 0, sedes.length);
    if (truncado || sinHuecos >= limite()) break;
    const enEsosDias = grupos.map((g) => g.filter((c) => datos.get(c)!.dias.every((d) => dias.includes(d))));
    if (enEsosDias.every((g) => g.length)) rec(enEsosDias, dias.length, sinHuecos);
  }
  return { mejores, exploradas, truncado };
}

export function planificar(oferta: Map<string, ClaseOfertada[]>, filtros: Filtros = {}, maximo = 5, tope = MAX_COMBINACIONES_EXPLORADAS): Resultado {
  if (oferta.size > MAX_MATERIAS) throw new Error(`Como máximo ${MAX_MATERIAS} materias (es el tope de PIA).`);
  const sinClases: string[] = [];
  const grupos: ClaseOfertada[][] = [];
  const orden = [...oferta.keys()];
  for (const [codigo, clases] of oferta) {
    const ok = clases.filter((c) => pasaFiltros(c, filtros));
    if (ok.length) grupos.push(ok);
    else sinClases.push(codigo);
  }
  const todas = [...oferta.values()].flat();
  const choques: Choques = new Map(todas.map((a) => [a, new Set(todas.filter((b) => solapan(a, b)))]));
  // Primero, si entran todas de alguna forma: saber que no se puede es mucho más rápido que buscar las mejores.
  const hay = grupos.length > 0 && hayAlguna(grupos, choques, tope);

  // Se busca aparte dentro de cada combinación de sedes, de menos sedes a más: así hay opciones en
  // sedes distintas aunque una sola tenga las mejores semanas. A cada una le toca una parte del tope.
  const sedes = [...new Set(grupos.flat().map((c) => c.sede))];
  const busquedas = (hay === false ? [] : subconjuntos(sedes, grupos.length).slice(1))
    .map((s) => ({ s, grupos: grupos.map((g) => g.filter((c) => s.includes(c.sede))) }))
    .filter((b) => b.grupos.every((g) => g.length));
  const porSedes: Combinacion[][] = [];
  let exploradas = 0;
  let truncado = false;
  busquedas.forEach((b, i) => {
    // Con diez combinaciones de sedes ya encontradas, una nueva entra solo si le gana a la décima.
    const corte = porSedes.map((m) => m[0]!.puntaje).sort((x, y) => x - y)[MAX_POR_SEDES - 1] ?? Infinity;
    const r = mejoresSemanas(b.grupos, b.s, choques, corte, Math.floor((tope - exploradas) / (busquedas.length - i)));
    exploradas += r.exploradas;
    truncado ||= r.truncado;
    if (r.mejores.length) porSedes.push(r.mejores);
  });
  const combinaciones = porSedes.flat().sort((a, b) => a.puntaje - b.puntaje);
  // Se devuelven en el orden en que se pidieron las materias, no en el de la búsqueda.
  for (const c of combinaciones) c.clases.sort((a, b) => orden.indexOf(a.codigo) - orden.indexOf(b.codigo));

  const conflictos: string[] = [];
  if (!combinaciones.length && grupos.length > 1) {
    for (let i = 0; i < grupos.length; i++) {
      for (let j = i + 1; j < grupos.length; j++) {
        const compatibles = grupos[i]!.some((a) => grupos[j]!.some((b) => !solapan(a, b)));
        if (!compatibles) conflictos.push(`${nombre(grupos[i]![0]!)} y ${nombre(grupos[j]![0]!)} chocan en todas sus clases`);
      }
    }
    if (!conflictos.length && !truncado) {
      conflictos.push(porQueNoHaySemana(grupos, [...oferta.values()].map((cs) => cs.filter((c) => pasaFiltros(c, {}))), choques, tope));
    }
  }
  return { combinaciones: combinaciones.slice(0, maximo), exploradas, truncado, sinClases, conflictos };
}

// Opciones variadas: la mejor de cada combinación de sedes (todo en Monserrat, Monserrat y Belgrano,
// online…), ordenadas por puntaje. Sin esto, todas las opciones salen en la sede que más clases tiene.
export function variadas(combos: Combinacion[], maximo = 5): Combinacion[] {
  const porSedes = new Map<string, Combinacion[]>();
  for (const c of combos) {
    const k = c.sedes.join('+');
    const g = porSedes.get(k);
    if (g) g.push(c); else porSedes.set(k, [c]);
  }
  const elegidas: Combinacion[] = [];
  // Primero la mejor de cada grupo de sedes; después se completa con las siguientes mejores.
  const grupos = [...porSedes.values()].sort((a, b) => a[0]!.puntaje - b[0]!.puntaje);
  for (let ronda = 0; elegidas.length < maximo; ronda++) {
    let agregada = false;
    for (const g of grupos) {
      if (g[ronda] && elegidas.length < maximo) { elegidas.push(g[ronda]!); agregada = true; }
    }
    if (!agregada) break;
  }
  return elegidas.sort((a, b) => a.puntaje - b.puntaje);
}

// Dónde y en qué turnos se dicta cada materia (para elegir sede con datos).
export function sedesPorMateria(oferta: Map<string, ClaseOfertada[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [codigo, clases] of oferta) {
    const m = new Map<string, Set<string>>();
    for (const c of clases) {
      if (!m.has(c.sede)) m.set(c.sede, new Set());
      m.get(c.sede)!.add(c.turno.toLowerCase());
    }
    out[codigo] = [...m].map(([sede, turnos]) => `${sede} (${[...turnos].join(', ')})`);
  }
  return out;
}
