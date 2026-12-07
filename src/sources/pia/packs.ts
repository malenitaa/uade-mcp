// Packs anuales en PIA (InscripcionPackBuscar.aspx): qué packs ofrece PIA para un turno y año, con las
// materias de cada uno (la lupa "Ver Detalle"). Solo lectura: nunca toca el carrito.
//
// PIA pide usuario y clave con un cartel del navegador (autenticación HTTP Basic, ver PIA-HANDOFF.md):
// el link firmado se abre con window.open desde la ventana visible de inscripciones, como hace el sitio,
// y el cartel lo completa la persona (o su navegador). page.goto falla sin mostrar el cartel.
import * as cheerio from 'cheerio';
import type { Page } from 'playwright-core';
import { ErrorDeUso } from '../../error-de-uso.js';
import { PIA } from '../inscripciones/index.js';

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

export interface Pack {
  indice: number; // fila en la grilla (la lupa de esa fila abre su detalle)
  pack: string;
  regimen: string;
  descripcion: string;
  turno: string;
  plan: string;
  anio: string;
  sede: string;
  duracion: string;
  vacantes: number | null;
}

export interface ClasePack {
  clase: string;
  sede: string;
  modalidad: string;
  turno: string;
  codigo: string;
  materia: string;
  idioma: string;
  dias: string[]; // LU, MA, MI, JU, VI, SA
  horario: string;
  desde: string;
  hasta: string;
  periodo: string; // p. ej. "1er CUATR 2027"
  evaluacion: string; // régimen de evaluación: PROMOCIÓN, EXAMEN FINAL OBLIGATORIO…
}

export function parsePacks(html: string): { packs: Pack[]; sinDatos: string | null } {
  const $ = cheerio.load(html);
  const sinDatos = clean($('#ContentPlaceHolder1_lblNoDataFound').text()) || null;
  const packs: Pack[] = [];
  $('table#ContentPlaceHolder1_grdPacks_grdResultados tr').each((_, tr) => {
    const td = $(tr).children('td');
    const lupa = $(tr).find('input[id*="btnVerDetalle_"]').attr('id');
    if (td.length < 10 || !lupa) return;
    const c = (i: number) => clean(td.eq(i).text());
    const v = Number(c(9));
    packs.push({ indice: Number(lupa.split('_').pop()), pack: c(1), regimen: c(2), descripcion: c(3), turno: c(4), plan: c(5), anio: c(6), sede: c(7), duracion: c(8), vacantes: c(9) && Number.isFinite(v) ? v : null });
  });
  return { packs, sinDatos };
}

const DIAS = ['LU', 'MA', 'MI', 'JU', 'VI', 'SA'] as const;

// El detalle sale en el cuadro de la lupa. Si la página trae más de una grilla (la del detalle anterior
// y la pedida), vale la última.
export function parseDetallePack(html: string): ClasePack[] {
  const $ = cheerio.load(html);
  const tabla = $('table[id$="ucInscripcionPackVerDetalle_grdClases"]').last();
  const clases: ClasePack[] = [];
  tabla.find('tr').each((_, tr) => {
    const td = $(tr).children('td');
    if (td.length < 17) return;
    const c = (i: number) => clean(td.eq(i).text());
    const [codigo, ...nombre] = c(5).split(' - ');
    const [desde = '', hasta = ''] = c(14).split(' ');
    const [ini = '', fin = ''] = c(13).split(' ');
    clases.push({
      clase: c(1), sede: c(2), modalidad: c(3), turno: c(4), codigo: codigo!.trim(), materia: nombre.join(' - ').trim(), idioma: c(6),
      dias: DIAS.filter((d) => /^true$/i.test($(tr).find(`input[id*="hidden${d}_"]`).attr('value') ?? '')),
      horario: fin ? `${ini} a ${fin}` : ini, desde, hasta, periodo: c(15), evaluacion: c(16),
    });
  });
  return clases;
}

const PASO_MS = 30_000;
const AUTENTICACION_MS = 180_000; // el cartel de usuario y clave lo completa la persona
const ANIOS = ['PRIMER', 'SEGUNDO', 'TERCER', 'CUARTO'];

export interface ResultadoPacks {
  turno: string;
  anio: string;
  carrera: string;
  packs: (Pack & { clases: ClasePack[] })[];
  sinDatos: string | null;
}

async function elegir(page: Page, id: string, quiere: (texto: string) => boolean, que: string): Promise<string> {
  const sel = page.locator(`select#ContentPlaceHolder1_${id}`);
  const opciones = (await sel.locator('option').evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: (o.textContent ?? '').trim() })))).filter((o) => o.v !== '-1' && o.t);
  const o = opciones.find((x) => quiere(norm(x.t)));
  if (!o) throw new ErrorDeUso(`PIA no ofrece ese ${que}. Opciones: ${opciones.map((x) => x.t).join(', ')}.`);
  await sel.selectOption(o.v);
  return o.t;
}

// Espera la respuesta de un postback: PIA a veces recarga la página entera y a veces (UpdatePanel)
// reemplaza solo un pedazo. En los dos casos, lo que se espera (`selector`) aparece como elemento nuevo.
async function postback(page: Page, selector: string, accion: () => Promise<void>): Promise<void> {
  await page.evaluate((sel) => { for (const e of document.querySelectorAll(sel)) e.setAttribute('data-mcp-viejo', ''); }, selector);
  await accion();
  await page.waitForFunction((sel) => [...document.querySelectorAll(sel)].some((e) => !e.hasAttribute('data-mcp-viejo')), selector, { timeout: PASO_MS });
}

const RESULTADOS = 'table#ContentPlaceHolder1_grdPacks_grdResultados, #ContentPlaceHolder1_lblNoDataFound';
const DETALLE = 'table[id$="ucInscripcionPackVerDetalle_grdClases"]';

export async function buscarPacks(inscripciones: Page, link: string, pedido: { turno: string; anio: number }, origen = PIA): Promise<ResultadoPacks> {
  if (new URL(link).origin !== origen) throw new Error('El link de la ventana de packs no es de PIA.');
  if (!(pedido.anio >= 1 && pedido.anio <= 4)) throw new ErrorDeUso('El año académico va de 1 a 4.');

  // 1. PIA en una pestaña nueva, abierta como la abre el sitio (así aparece el cartel de usuario y clave).
  const [page] = await Promise.all([
    inscripciones.context().waitForEvent('page', { timeout: PASO_MS }),
    inscripciones.evaluate((u) => { window.open(u, '_blank'); }, link),
  ]);
  page.on('dialog', () => {});
  await page.locator('select#ContentPlaceHolder1_cboTurno').waitFor({ timeout: AUTENTICACION_MS });
  await page.bringToFront().catch(() => {});

  // 2. Turno, año y Buscar (la carrera queda la que PIA elige).
  const turno = await elegir(page, 'cboTurno', (t) => t.includes(norm(pedido.turno)), 'turno');
  const anio = await elegir(page, 'cboAnioAcademico', (t) => t.startsWith(ANIOS[pedido.anio - 1]!), 'año');
  const carrera = clean(await page.locator('select#ContentPlaceHolder1_cboCarrera option:checked').textContent().catch(() => null) ?? undefined);
  await postback(page, RESULTADOS, () => page.locator('#ContentPlaceHolder1_btnBuscar').click({ timeout: PASO_MS }));
  const { packs, sinDatos } = parsePacks(await page.content());

  // 3. El detalle de cada pack: la lupa de su fila. El carrito de al lado no se toca.
  const conClases: ResultadoPacks['packs'] = [];
  for (const p of packs) {
    await postback(page, DETALLE, () => page.locator(`#ContentPlaceHolder1_grdPacks_grdResultados_btnVerDetalle_${p.indice}`).click({ force: true, timeout: PASO_MS }));
    conClases.push({ ...p, clases: parseDetallePack(await page.content()) });
    await page.keyboard.press('Escape').catch(() => {});
  }
  return { turno, anio, carrera, packs: conClases, sinDatos: conClases.length ? null : sinDatos };
}
