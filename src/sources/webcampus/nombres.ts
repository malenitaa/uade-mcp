// Cómo se compara el nombre de una materia con lo que escribió la persona. Una sola regla para el
// programa, los exámenes previos y las clases de consulta: por palabras enteras, sin tildes, signos,
// artículos ni orden, y con los números del 1 al 10 iguales a I … X ("Programación 2" es
// PROGRAMACIÓN II). Nunca por pedazos de texto: "contabilidad i" no es CONTABILIDAD INTERNACIONAL.
const STOP = new Set(['DE', 'DEL', 'LA', 'LAS', 'EL', 'LOS', 'EN', 'Y', 'E', 'A', 'AL', 'PARA', 'CON', 'POR', 'O', 'U']);
const ROMANOS: Record<string, string> = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII', 9: 'IX', 10: 'X' };

const palabras = (s: string): string[] =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => ROMANOS[w] ?? w);

// 'completa': las mismas palabras. 'parcial': todas las de la consulta están en el nombre, que tiene
// más; una palabra de cuatro letras o más alcanza con que sea el comienzo ("progra"), las cortas
// (los números) tienen que ser iguales: "1" no coincide con II ni con III.
export function coincideNombre(nombre: string, consulta: string): 'completa' | 'parcial' | null {
  const n = palabras(nombre);
  const q = palabras(consulta);
  if (!q.length) return null;
  if (q.every((w) => n.includes(w)) && n.every((w) => q.includes(w))) return 'completa';
  return q.every((w) => n.some((x) => x === w || (w.length >= 4 && x.startsWith(w)))) ? 'parcial' : null;
}

// De una lista, las de coincidencia completa; si no hay ninguna, las parciales. Puede devolver
// varias: quien llama las lista y pregunta, no elige.
export function buscarPorNombre<T>(items: T[], nombre: (item: T) => string, consulta: string): T[] {
  const con = items.map((item) => ({ item, c: coincideNombre(nombre(item), consulta) }));
  const completas = con.filter((x) => x.c === 'completa');
  return (completas.length ? completas : con.filter((x) => x.c === 'parcial')).map((x) => x.item);
}
