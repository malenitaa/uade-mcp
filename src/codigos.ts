// La forma de los códigos de UADE, escrita una sola vez: la usan los parámetros de las tools y los
// lectores de páginas. La letra de adelante es la variante: V = online, P = Costa Argentina.
const FORMA_PLAN = '[A-Z]?\\d+'; // 13121, V10523 (carrera online), 2218325 (doble titulación)
export const PLAN = new RegExp(`^${FORMA_PLAN}$`);
// "Plan: V10523", como lo titula la página de Correlativas.
export const PLAN_EN_TITULO = new RegExp(`Plan:\\s*(${FORMA_PLAN})`);
export const MATERIA = /^[A-Z]?\d+(\.\d+)+$/; // 3.1.024, V1.1.083
// Para comparar códigos de fuentes distintas: el cronograma de previos usa la letra y el plan no siempre.
export const sinLetra = (codigo: string): string => codigo.replace(/^[A-Z]/, '');
