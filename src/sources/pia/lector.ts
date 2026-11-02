// Lectura de PIA (inscripcionespia.uade.edu.ar) en la ventana visible de la persona, la misma que usa
// pia_add_to_cart: lista de materias de una ventana de inscripción (con su estado: con clases, "Sin
// Clases en el Período", no elegible) y búsqueda de clases con vacantes y condiciones. Solo lectura:
// elige materias, turno y días, aprieta Buscar y lee la grilla. No agrega nada al carrito.
//
// Va por el navegador porque PIA responde 401 (Basic) al link firmado si no viene acompañado de la
// sesión de Inscripciones que lo generó: el link lleva un `cookie=` dentro del `param` y PIA lo cruza
// con la cookie del navegador. Por eso el link se pide desde la ventana misma (linkDeVentana), con
// su sesión, y no con el cliente HTTP (docs/PIA-HANDOFF.md).
import type { Page } from 'playwright-core';
import { ErrorDeUso } from '../../error-de-uso.js';
import { INSCRIPCIONES, parseVentanas, PIA } from '../inscripciones/index.js';
import { CONTROLES, DIAS_PIA, parseBuscador, parseClases, parseMaterias, type Buscador, type ClasePia, type MateriaPia } from './parse.js';

export interface Busqueda {
  materias: string[]; // códigos
  turno?: string; // nombre (MAÑANA, NOCHE, INTENSIVO…); si hay uno solo se usa ese
  dias?: string[]; // L, M, MI, J, V, S
}

export interface Ventana {
  cicloLectivo: string;
  periodo: string;
  carrera: string;
  turnos: string[];
}

export interface ResultadoBusqueda extends Ventana {
  materias: MateriaPia[]; // las pedidas, con su estado ("Sin Clases en el Período"…)
  clases: ClasePia[];
}

const PASO_MS = 30_000;
const campo = (name: string) => `input[name="${name}"]`;
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

function validar(link: string, origen: string): void {
  if (new URL(link).origin !== origen) throw new Error('El link de inscripción no es de PIA.');
}

// El link firmado de una ventana abierta, pedido desde la sesión del navegador (ObtenerInscripciones
// es el parcial que carga la pestaña "Inscribite"). Queda dentro del proceso: nunca se devuelve al modelo.
export async function linkDeVentana(page: Page, nombre: string, sitio = INSCRIPCIONES): Promise<string> {
  if (new URL(page.url()).origin !== sitio) await page.goto(`${sitio}/`, { waitUntil: 'domcontentloaded', timeout: PASO_MS });
  const html = await page.evaluate(async () => (await fetch('/Home/ObtenerInscripciones', { credentials: 'include' })).text());
  const v = parseVentanas(html).find((x) => x.nombre === nombre && x.link);
  if (!v?.link) throw new ErrorDeUso(`La ventana "${nombre}" no aparece abierta con tu sesión en el navegador. Probá uade_login y de nuevo.`);
  return v.link;
}

const ventanaDe = (b: Buscador): Ventana => ({ cicloLectivo: b.cicloLectivo, periodo: b.periodo, carrera: b.carrera, turnos: b.turnos.map((t) => t.nombre) });

// Abre la ventana de inscripción y la lista de materias de la carrera (botón "Seleccionar materias").
export async function leerMaterias(page: Page, link: string, origen = PIA): Promise<Ventana & { materias: MateriaPia[] }> {
  validar(link, origen);
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: PASO_MS });
  const buscador = parseBuscador(await page.content());
  await page.locator(campo(CONTROLES.seleccionarMaterias)).first().click({ timeout: PASO_MS });
  await page.locator('table.gridViewMaterias').first().waitFor({ timeout: PASO_MS });
  return { ...ventanaDe(buscador), materias: parseMaterias(await page.content()) };
}

export async function buscarClases(page: Page, link: string, b: Busqueda, origen = PIA): Promise<ResultadoBusqueda> {
  if (!b.materias.length || b.materias.length > 6) throw new ErrorDeUso('Elegí entre 1 y 6 materias (es el tope de PIA).');
  const { materias, ...ventana } = await leerMaterias(page, link, origen);

  const pedidas: MateriaPia[] = [];
  for (const codigo of b.materias) {
    const m = materias.find((x) => x.codigo === codigo);
    if (!m) throw new ErrorDeUso(`La materia ${codigo} no está en la lista de PIA para esta ventana. Hay ${materias.length} materias: ${materias.map((x) => x.codigo).join(', ')}.`);
    pedidas.push(m);
  }
  const elegibles = pedidas.filter((m) => m.chk);
  if (!elegibles.length) return { ...ventana, materias: pedidas, clases: [] };

  const turnos = await page.locator(`select[name="${CONTROLES.turno}"] option`).evaluateAll((os) =>
    os.map((o) => ({ id: (o as HTMLOptionElement).value, nombre: (o.textContent ?? '').trim() })).filter((o) => o.id !== '-1' && o.nombre));
  let turno = turnos.find((t) => b.turno && norm(t.nombre).includes(norm(b.turno)));
  if (!turno && !b.turno && turnos.length === 1) turno = turnos[0];
  if (!turno) throw new ErrorDeUso(`PIA pide un turno. Opciones para esta ventana: ${turnos.map((t) => t.nombre).join(', ') || 'ninguna'}.`);
  const chkDias: string[] = [];
  for (const d of b.dias ?? []) {
    const chk = DIAS_PIA[norm(d)];
    if (!chk) throw new ErrorDeUso(`Día inválido: ${d}. Usá L, M, MI, J, V o S.`);
    chkDias.push(chk);
  }

  for (const m of elegibles) await page.locator(campo(m.chk!)).check({ timeout: PASO_MS });
  await page.locator(`select[name="${CONTROLES.turno}"]`).selectOption(turno.id);
  for (const chk of chkDias) await page.locator(campo(chk)).check({ timeout: PASO_MS });
  await page.locator(campo(CONTROLES.buscar)).first().click({ timeout: PASO_MS });
  await page.locator('table.grillaInscripcion, span[id*="lblMateriaDescripcion"], :text-matches("Sin Clases|No se encontraron", "i")').first().waitFor({ timeout: PASO_MS });
  return { ...ventana, materias: pedidas, clases: parseClases(await page.content()) };
}
