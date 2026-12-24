// Fragmentos alrededor de cada aparición de la consulta (por palabras, sin tildes). Sirve para
// devolver solo la parte pertinente de un texto largo (secciones de WebCampus, PDFs del calendario).
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const MAX_FRAGMENTOS = 8;
// Palabras que están en casi cualquier fila o párrafo: buscarlas gasta los fragmentos en cualquier parte.
const VACIAS = new Set(['las', 'los', 'del', 'para', 'por', 'con', 'una', 'uno', 'unas', 'unos', 'que', 'sus', 'sin']);

// Palabras de una consulta, sin tildes ni mayúsculas: se separa por espacios y signos (una coma o un
// signo de pregunta no quedan pegados a la palabra), un código con puntos (3.4.071) queda entero y
// las palabras vacías se ignoran, salvo que la consulta no tenga otra cosa.
export function palabrasDeConsulta(consulta: string): string[] {
  const todas = [...new Set(norm(consulta).match(/\d+(?:\.\d+)+|[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length >= 3);
  const utiles = todas.filter((w) => !VACIAS.has(w));
  return utiles.length ? utiles : todas;
}

// Si las apariciones no entran en MAX_FRAGMENTOS, se eligen primero un fragmento por cada palabra de
// la consulta (las más raras antes: son las que distinguen una materia de otra) y después los que
// más palabras raras juntan; el último elemento avisa cuántos quedaron afuera. Así una lista de
// varias materias no se gasta en la palabra que comparten muchas filas ("introducción").
export function fragmentos(texto: string, consulta: string, radio = 350): string[] {
  const t = norm(texto);
  const palabras = palabrasDeConsulta(consulta);
  const proxima = new Map(palabras.map((w) => [w, t.indexOf(w)]));
  const ventanas: { ini: number; fin: number; palabras: string[] }[] = [];
  let desde = 0;
  for (;;) {
    for (const [w, i] of proxima) {
      if (i < 0) proxima.delete(w);
      else if (i < desde) proxima.set(w, t.indexOf(w, desde));
    }
    const hits = [...proxima.values()].filter((i) => i >= 0);
    if (!hits.length) break;
    const i = Math.min(...hits);
    const ini = Math.max(0, i - radio);
    const fin = Math.min(texto.length, i + radio);
    const trozo = t.slice(i, fin);
    ventanas.push({ ini, fin, palabras: palabras.filter((w) => trozo.includes(w)) });
    desde = fin;
  }
  let elegidas = ventanas;
  if (ventanas.length > MAX_FRAGMENTOS) {
    const enCuantas = new Map(palabras.map((w) => [w, ventanas.filter((v) => v.palabras.includes(w)).length]));
    const peso = (v: (typeof ventanas)[number]) => v.palabras.reduce((n, w) => n + 1 / enCuantas.get(w)!, 0);
    const porPeso = [...ventanas].sort((a, b) => peso(b) - peso(a));
    const set = new Set<(typeof ventanas)[number]>();
    for (const w of [...palabras].sort((a, b) => enCuantas.get(a)! - enCuantas.get(b)!)) {
      if (set.size >= MAX_FRAGMENTOS) break;
      if (![...set].some((v) => v.palabras.includes(w))) {
        const mejor = porPeso.find((v) => v.palabras.includes(w));
        if (mejor) set.add(mejor);
      }
    }
    for (const v of porPeso) if (set.size < MAX_FRAGMENTOS) set.add(v);
    elegidas = ventanas.filter((v) => set.has(v));
  }
  const out = elegidas.map(({ ini, fin }) => (ini > 0 ? '…' : '') + texto.slice(ini, fin).trim() + (fin < texto.length ? '…' : ''));
  const afuera = ventanas.length - elegidas.length;
  if (afuera) out.push(`(hay más apariciones: ${afuera} ${afuera > 1 ? 'fragmentos quedaron' : 'fragmento quedó'} afuera; para verlos, buscá con menos palabras o con el código de la materia)`);
  return out;
}
