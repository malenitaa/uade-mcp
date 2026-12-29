// Tabla de aranceles del PDF oficial (SharePoint ArchivosAranceles), que WebCampus enlaza desde
// Aranceles. Por carrera y turno trae tres valores: matrícula cuatrimestral, cuota mensual de
// referencia (5 materias de 68 hs) y cuota mensual por materia individual. El texto del PDF sale
// desordenado (títulos después de las filas), pero cada tabla empieza con el mismo encabezado: son tres
// por campus, en ese orden. Cada fila vale para la tabla en la que está, no por cuántas veces ya salió
// su código: a varias carreras les falta alguna fila.
import { PageChangedError } from './parse.js';

export interface PorTurno {
  manana: number | null;
  tarde: number | null;
  noche: number | null;
}

export interface ArancelCarrera {
  codigo: string;
  carrera: string;
  facultad: string | null;
  campus: 'Buenos Aires' | 'Costa Argentina';
  matriculaCuatrimestral: PorTurno | null;
  cuotaMensual5Materias: PorTurno | null;
  cuotaMensualPorMateria: PorTurno | null;
}

// Una carrera online (código con V). Va sin monto: su fila trae un solo valor y el texto del PDF
// lo deja suelto, lejos de la fila, así que no se puede saber con certeza cuál es el suyo.
export interface CarreraOnline {
  codigo: string;
  carrera: string;
}

export interface Aranceles {
  vigenciaDesde: string | null; // ISO
  derechoAdmision: number | null;
  derechoAdmisionCosta: number | null;
  carreras: ArancelCarrera[];
  online: CarreraOnline[];
  notas: string[];
}

// Hoy el PDF trae ~140 carreras. Si un día salen muchas menos, cambió el formato y no hay que
// responder con una tabla a medias.
export const MIN_CARRERAS_ARANCEL = 40;

const VALOR = '(\\d{1,3}(?:\\.\\d{3})+|----)';
// código (P = Costa Argentina; los V = online se saltean: su fila no trae tres valores), nombre sin
// dígitos (así nunca se come el código de la fila siguiente) y tres valores.
const FILA = new RegExp(`(?<![\\w.])(P?\\d{1,5})\\s+([^\\d]{3,120}?)\\s+${VALOR}\\s+${VALOR}\\s+${VALOR}(?![\\d.])`, 'g');

const FILA_ONLINE = /(?<![\w.])(V\d{1,4})\s+([^\d]{3,120}?\(ONLINE\))/gi;

const INICIO_TABLA = /Cod\. Facultad Cod\.Carr\.( Campus UADE Costa Argentina)?/g;
const CAMPOS = ['matriculaCuatrimestral', 'cuotaMensual5Materias', 'cuotaMensualPorMateria'] as const;

const num = (s: string): number | null => (s === '----' ? null : Number(s.replace(/\./g, '')));
const limpiar = (s: string): string => s.replace(/\s+/g, ' ').replace(/\s*\(\*+\)\s*$/, '').trim();

export function parseAranceles(texto: string, minimoCarreras = MIN_CARRERAS_ARANCEL): Aranceles {
  const t = texto.replace(/\s+/g, ' ');
  const facultades: { pos: number; nombre: string }[] = [];
  for (const m of t.matchAll(/Facultad de [A-Za-zÁÉÍÓÚÑáéíóúñ ]+?(?= - Carreras| \(Online\)| Mañana| Cod)/g)) facultades.push({ pos: m.index!, nombre: m[0].trim() });
  const facultadEn = (pos: number): string | null => facultades.filter((f) => f.pos < pos).at(-1)?.nombre ?? null;

  const cambioDeFormato = (que: string) => new PageChangedError(`tabla de aranceles (el PDF cambió de formato: ${que}; consultá el texto con webcampus_section aranceles_pdf)`);
  const cuantas = { 'Buenos Aires': 0, 'Costa Argentina': 0 };
  const tablas = [...t.matchAll(INICIO_TABLA)].map((m) => {
    const campus = m[1] ? 'Costa Argentina' : 'Buenos Aires';
    return { pos: m.index!, campus, campo: CAMPOS[cuantas[campus]++] } as const;
  });
  // Con más o menos de tres no se sabe cuál es cuál: mejor ningún monto que uno en el lugar de otro. Las de
  // Costa pueden no estar (si están y no se reconocen, se nota abajo, por sus filas); las de Buenos Aires, no.
  for (const [campus, n] of Object.entries(cuantas)) if (n !== CAMPOS.length && (n || campus === 'Buenos Aires')) throw cambioDeFormato(`${n} tablas de ${campus} en vez de ${CAMPOS.length}`);

  // Por campus, código y plan: el mismo código en los dos campus, o con "(Plan Nuevo…)" en el nombre, son filas
  // de carreras distintas, con otros montos.
  const porCodigo = new Map<string, ArancelCarrera>();
  for (const m of t.matchAll(FILA)) {
    const [, codigo, nombre, a, b, c] = m as unknown as [string, string, string, string, string, string];
    if (/Cod\.|Facultad|Carreras|Turnos|Valor|Asignaturas/.test(nombre)) continue; // encabezados y notas pegados
    const tabla = tablas.filter((x) => x.pos < m.index!).at(-1);
    if (!tabla?.campo) continue;
    // Una carrera de Costa fuera de sus tablas: no se reconoció el encabezado y los montos irían a otro lugar.
    if (tabla.campus !== 'Costa Argentina' && /^P|\(Costa Argentina\)/.test(`${codigo} ${nombre}`)) throw cambioDeFormato(`${codigo} es de Costa Argentina y no está en sus tablas`);
    const valores: PorTurno = { manana: num(a), tarde: num(b), noche: num(c) };
    const clave = `${tabla.campus} ${codigo} ${nombre.match(/\(Plan [^)]*\)/i)?.[0] ?? ''}`;
    let fila = porCodigo.get(clave);
    if (!fila) {
      fila = {
        codigo,
        carrera: limpiar(nombre),
        facultad: facultadEn(m.index!),
        campus: tabla.campus,
        matriculaCuatrimestral: null,
        cuotaMensual5Materias: null,
        cuotaMensualPorMateria: null,
      };
      porCodigo.set(clave, fila);
    }
    fila[tabla.campo] ??= valores;
  }
  const carreras = [...porCodigo.values()];
  if (carreras.length < minimoCarreras) {
    throw cambioDeFormato(`${carreras.length} carreras legibles`);
  }

  const online = new Map<string, CarreraOnline>();
  for (const m of t.matchAll(FILA_ONLINE)) online.set(m[1]!, { codigo: m[1]!, carrera: m[2]!.replace(/\s+/g, ' ').trim() });

  const vig = t.match(/VIGENTES A PARTIR DEL (\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const admision = t.match(/Derecho de Admisión (\d[\d.]*)/);
  const admisionCosta = t.match(/Derecho de Admisión - Costa Argentina (\d[\d.]*)/);
  const notas: string[] = [];
  const virtual = t.match(/Los aranceles del Turno Virtual[^.]+\.(?:[^.]+ONLINE\.)?/);
  if (virtual) notas.push(limpiar(virtual[0]));
  const sujeto = t.match(/El valor del arancel está sujeto a la fecha en la que se concreta su pago\.?/);
  if (sujeto) notas.push(sujeto[0]);
  return {
    vigenciaDesde: vig ? `${vig[3]}-${vig[2]!.padStart(2, '0')}-${vig[1]!.padStart(2, '0')}` : null,
    derechoAdmision: admision ? num(admision[1]!) : null,
    derechoAdmisionCosta: admisionCosta ? num(admisionCosta[1]!) : null,
    carreras,
    online: [...online.values()],
    notas,
  };
}

const ABREV: Record<string, string> = { tec: 'tecnologia', inf: 'informacion', adm: 'administracion', cs: 'ciencias', lic: 'lic', ing: 'ingenieria', gest: 'gestion' };
const tokens = (s: string): string[] =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(plan[^)]*\)/g, '').split(/[^a-z0-9]+/)
    .map((x) => ABREV[x] ?? x).filter((x) => x.length > 2 && !['del', 'las', 'los', 'con', 'por', 'para'].includes(x));

// Puntaje 0..1: qué parte de las palabras de la consulta aparece (por prefijo) en el nombre de la
// carrera. Sirve tanto para "gestion de tecnologia" como para el nombre abreviado de WebCampus.
export function coincidencia(consulta: string, carrera: string): number {
  const q = tokens(consulta);
  const c = tokens(carrera);
  if (!q.length) return 0;
  const ok = q.filter((w) => c.some((x) => x.startsWith(w) || w.startsWith(x))).length;
  return ok / q.length;
}

// Las carreras online que coinciden con la consulta (misma vara que buscarCarrera): candidatas.
export function buscarOnline(a: Aranceles, consulta: string): CarreraOnline[] {
  return a.online.filter((o) => coincidencia(consulta, o.carrera) >= 0.6);
}

// La versión online de una carrera presencial: la fila con el mismo nombre más "(ONLINE)".
export function versionOnline(a: Aranceles, c: ArancelCarrera): CarreraOnline | undefined {
  const nombre = (s: string) => tokens(s).filter((x) => x !== 'online').sort().join(' ');
  return a.online.find((o) => nombre(o.carrera) === nombre(c.carrera));
}

// Los montos que el PDF no trae para esa carrera: sin fila en esa tabla, o con guiones en los tres turnos.
export function montosFaltantes(c: ArancelCarrera): string[] {
  const nombres = { matriculaCuatrimestral: 'matrícula cuatrimestral', cuotaMensual5Materias: 'cuota mensual por 5 materias', cuotaMensualPorMateria: 'cuota mensual por materia' };
  return CAMPOS.filter((k) => Object.values(c[k] ?? {}).every((v) => v === null)).map((k) => nombres[k]);
}

export function buscarCarrera(a: Aranceles, consulta: string, maximo = 5, costa = /costa|pinamar/i.test(consulta)): ArancelCarrera[] {
  // Hay carreras de Costa que no lo dicen en el nombre: para esas, la sede no cuenta como palabra que falta.
  const nombre = consulta.replace(/\b(costa|argentina|pinamar)\b/gi, ' ');
  const puntaje = (c: ArancelCarrera) => {
    const p = coincidencia(consulta, c.carrera);
    return p < 0.6 && c.campus !== 'Buenos Aires' ? coincidencia(nombre, c.carrera) : p;
  };
  return a.carreras
    .map((c) => ({ c, p: puntaje(c) }))
    .filter(({ c, p }) => p >= 0.6 && (costa || c.campus === 'Buenos Aires'))
    .sort((x, y) => y.p - x.p || x.c.carrera.length - y.c.carrera.length)
    .slice(0, maximo)
    .map(({ c }) => c);
}
