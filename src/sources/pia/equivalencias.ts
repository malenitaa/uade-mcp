// Simulación de equivalencias (WebCampus › Académico › Consultas): qué materias de otro plan se
// reconocerían con lo que la persona ya tiene aprobado. Solo lectura: no inicia ningún trámite.
//
// El simulador es una página de PIA incrustada en WebCampus. Antes pide un "acceso seguro": un botón
// abre el portal de PIA en una ventanita (Microsoft puede pedir usuario y clave ahí; los escribe la
// persona) y recién entonces se habilita "Continuar". El legajo viene fijo y nunca se escribe; el
// botón "Imprimir Reporte" no se toca.
import * as cheerio from 'cheerio';
import type { Frame, Page } from 'playwright-core';
import { ErrorDeUso } from '../../error-de-uso.js';
import { PIA_EXAMEN } from '../inscripciones/index.js';
import { WEBCAMPUS } from '../webcampus/client.js';

const clean = (s: string | undefined | null): string => (s ?? '').replace(/\s+/g, ' ').trim();
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

// reconocida: PIA la da por aprobada. pendiente: tiene materia de origen, todavía sin aprobar.
// sin_equivalencia: ninguna materia del plan de origen la cubre.
export type EstadoEquivalencia = 'reconocida' | 'pendiente' | 'sin_equivalencia';

export interface MateriaSimulada {
  orden: number | null;
  codigo: string;
  materia: string;
  estado: EstadoEquivalencia;
  origen: { codigo: string; materia: string; regla: string | null } | null;
  condicion: string; // tal cual lo muestra PIA: APROBADA, NO APROBADA o vacío
  coloquio: string;
  soloPlanConjunto: string;
  informacionInterna: string;
}

export interface Simulacion {
  anios: { anio: string; materias: MateriaSimulada[] }[];
  mensaje: string | null; // error que muestra PIA arriba del formulario
}

export function parseSimulacion(html: string): Simulacion {
  const $ = cheerio.load(html);
  const anios: Simulacion['anios'] = [];
  $('table[id$="grdReglas_ctl00"] > tbody > tr').each((_, tr) => {
    const td = $(tr).children('td');
    if ($(tr).hasClass('rgGroupHeader')) {
      anios.push({ anio: clean(td.last().text()).replace(/^-:\s*/, ''), materias: [] });
      return;
    }
    if (td.length < 10) return;
    const c = (i: number) => clean(td.eq(i).text());
    if (!c(6)) return;
    const regla = /\((\d+)\)$/.exec(c(2));
    const origen = c(1) ? { codigo: c(1), materia: regla ? c(2).slice(0, regla.index).trim() : c(2), regla: regla ? regla[1]! : null } : null;
    if (!anios.length) anios.push({ anio: '', materias: [] });
    anios[anios.length - 1]!.materias.push({
      orden: c(5) ? Number(c(5)) : null, codigo: c(6), materia: c(7),
      estado: !origen ? 'sin_equivalencia' : norm(c(3)) === 'APROBADA' ? 'reconocida' : 'pendiente',
      origen, condicion: c(3), coloquio: c(4), soloPlanConjunto: c(8), informacionInterna: c(9),
    });
  });
  return { anios, mensaje: clean($('[id$="_valMensaje"]').text()) || null };
}

export interface FilaBuscador { codigo: string; nombre: string; desde: string; hasta: string; visible: boolean }

// Las ventanas de la lupa (CarreraBuscador.aspx y PlanBuscador.aspx) tienen la misma grilla.
export function parseBuscador(html: string): FilaBuscador[] {
  const $ = cheerio.load(html);
  const filas: FilaBuscador[] = [];
  $('table[id^="grd"][id$="_ctl01"] > tbody > tr').each((_, tr) => {
    const td = $(tr).children('td');
    if (td.length < 6) return;
    const c = (i: number) => clean(td.eq(i).text());
    filas.push({ codigo: c(1), nombre: c(2), desde: c(3), hasta: c(4), visible: /^si$/i.test(c(5)) });
  });
  return filas;
}

const PASO_MS = 30_000;
const AUTENTICACION_MS = 180_000; // usuario y clave los escribe la persona
const VALIDAR_MS = 10_000;
const CAMPO = (c: string) => `[id$="_pes${c}_TextBoxCodigo"]`;
const DESC = (c: string) => `[id$="_pes${c}_LabelDescripcion"]`;
const GRILLA = 'table[id$="grdReglas_ctl00"]';

export interface PedidoSimulacion {
  destino?: string; // nombre (o parte) o código de la carrera de destino
  planDestino?: string;
  planOrigen?: string;
}

export interface ResultadoSimulacion extends Simulacion {
  origen: { carrera: string; plan: string };
  destino: { carrera: string; plan: string };
  aviso: string | null; // el cartel de PIA al entrar
}

const lista = (fs: FilaBuscador[]) => fs.map((f) => `${f.codigo} (${f.nombre}${f.visible ? '' : ', no vigente'})`).join('; ');

// Abre la lupa de un campo, busca y devuelve las filas. No elige nada en la ventanita: la cierra.
async function lupa(frame: Frame, campo: string, completar?: (v: Page) => Promise<void>): Promise<FilaBuscador[]> {
  const [v] = await Promise.all([
    frame.page().waitForEvent('popup', { timeout: PASO_MS }),
    frame.locator(CAMPO(campo)).locator('xpath=following::a[@href="#"][1]').click({ timeout: PASO_MS }),
  ]);
  try {
    await v.locator('#btnBuscar').waitFor({ timeout: PASO_MS });
    if (completar) await completar(v);
    await Promise.all([v.waitForNavigation({ timeout: PASO_MS }), v.locator('#btnBuscar').click()]);
    return parseBuscador(await v.content());
  } finally {
    await v.close().catch(() => {});
  }
}

// Escribe un código y aprieta la tilde: PIA lo valida y completa la descripción. Si no existe, la deja vacía.
async function validar(frame: Frame, campo: string, codigo: string, que: string): Promise<string> {
  await frame.locator(CAMPO(campo)).fill(codigo, { timeout: PASO_MS });
  await frame.locator(`[id$="_pes${campo}_ctl01"]`).click({ timeout: PASO_MS });
  try {
    await frame.waitForFunction(([c, d, cod]) => (document.querySelector<HTMLInputElement>(c!)?.value === cod) && !!document.querySelector(d!)?.textContent?.trim(), [CAMPO(campo), DESC(campo), codigo], { timeout: VALIDAR_MS });
  } catch {
    throw new ErrorDeUso(`PIA no reconoce ${que} "${codigo}".`);
  }
  return clean(await frame.locator(DESC(campo)).textContent());
}

async function carreraDestino(frame: Frame, texto: string): Promise<FilaBuscador> {
  const q = norm(texto);
  let filas = await lupa(frame, 'CarreraDestino', (v) => v.locator('#txtNombreAbre').fill(texto));
  if (!filas.length) filas = (await lupa(frame, 'CarreraDestino', (v) => v.locator('#txtCodigo').fill(texto))).filter((f) => norm(f.codigo) === q);
  if (!filas.length) throw new ErrorDeUso(`PIA no encuentra ninguna carrera con "${texto}". Probá con una parte del nombre (por ejemplo "INFORM").`);
  const exacta = filas.filter((f) => norm(f.codigo) === q);
  const porNombre = filas.filter((f) => norm(f.nombre) === q && !f.hasta);
  const una = exacta.length === 1 ? exacta[0] : filas.length === 1 ? filas[0] : porNombre.length === 1 ? porNombre[0] : undefined;
  if (!una) throw new ErrorDeUso(`Hay más de una carrera con "${texto}". Pasá el código de la que querés: ${lista(filas)}.`);
  return una;
}

export async function simularEquivalencias(page: Page, pedido: PedidoSimulacion, sitios = { webcampus: WEBCAMPUS, pia: PIA_EXAMEN }): Promise<ResultadoSimulacion> {
  if (!pedido.destino && !pedido.planDestino) throw new ErrorDeUso('Hace falta la carrera de destino (o el código de su plan).');

  // 1. La entrada del menú. Si el perfil no tiene sesión de WebCampus, "Entrar" manda a Microsoft, que la reconoce.
  const entrada = `${sitios.webcampus}/Principal.aspx?MenuItemId=408`;
  await page.goto(entrada);
  if (/\/login\.aspx$/i.test(new URL(page.url()).pathname)) {
    await page.click('#ctl00_ContentPlaceHolderMain_btnEntrar', { timeout: 10_000 }).catch(() => {});
    await page.waitForURL((u) => u.origin === sitios.webcampus && !/\/login\.aspx$/i.test(u.pathname), { timeout: AUTENTICACION_MS });
    await page.goto(entrada);
  }
  // Con el acceso seguro ya hecho en esta sesión (otra simulación en la misma ventana), WebCampus manda directo al simulador.
  if (!/\/SimuladorEquivalencias\.aspx$/i.test(new URL(page.url()).pathname)) {
    // La misma pantalla de "acceso seguro" sirve para otros trámites (notas, actas, datos): solo se sigue si es la del simulador.
    const tipo = await page.evaluate(() => (globalThis as { tipoOrigen?: unknown }).tipoOrigen).catch(() => null);
    if (tipo !== 'simulador') throw new Error('WebCampus no mostró la pantalla de acceso al simulador de equivalencias.');

    // 2. Acceso seguro: la ventanita del portal de PIA. Termina sola cuando PIA valida a la persona.
    const [portal] = await Promise.all([
      page.waitForEvent('popup', { timeout: PASO_MS }),
      page.click('#btnAbrirSesion', { timeout: PASO_MS }),
    ]);
    await portal.bringToFront().catch(() => {});
    await portal.waitForURL((u) => u.origin === sitios.pia, { timeout: AUTENTICACION_MS }).catch(() => {
      throw new ErrorDeUso('Pasaron 3 minutos sin que se complete el inicio de sesión en la ventanita de UADE (usuario y clave los escribe la persona ahí). Volvé a pedirlo cuando puedas completarlo.');
    });
    if (!portal.isClosed()) await portal.waitForEvent('close', { timeout: 60_000 }).catch(() => {});
    await page.bringToFront().catch(() => {});
    await Promise.all([
      page.waitForURL(/\/SimuladorEquivalencias\.aspx/i, { timeout: PASO_MS }),
      page.click('#ctl00_ContentPlaceHolderMain_BtnContinuar', { timeout: PASO_MS }),
    ]);
  }

  // 3. El simulador (PIA, en un iframe) y su cartel de entrada.
  const marco = await page.waitForSelector('iframe[src*="AsignarEquivalenciaReglaSimular.aspx"]', { state: 'attached', timeout: PASO_MS });
  const frame = await marco.contentFrame();
  if (!frame) throw new Error('No se pudo abrir el simulador de equivalencias.');
  await frame.locator(CAMPO('PlanOrigen')).waitFor({ timeout: PASO_MS });
  if (new URL(frame.url()).origin !== sitios.pia) throw new Error('El simulador de equivalencias no es de PIA.');
  const ok = frame.locator('[id$="msjConfirmacion_btnConfirmar"]');
  let aviso: string | null = null;
  if (await ok.isVisible().catch(() => false)) {
    aviso = clean(await frame.locator('[id$="msjConfirmacion_lblContenidoTexto"]').textContent()) || null;
    await ok.click({ timeout: PASO_MS });
    await ok.waitFor({ state: 'hidden', timeout: PASO_MS });
  }

  // 4. Plan de origen: el de la persona (su lupa lista solo los suyos).
  let planOrigen = pedido.planOrigen;
  if (!planOrigen) {
    const propios = await lupa(frame, 'PlanOrigen');
    if (propios.length !== 1) throw new ErrorDeUso(propios.length ? `Tenés más de un plan. Pasá el de origen: ${lista(propios)}.` : 'PIA no muestra ningún plan tuyo para usar de origen.');
    planOrigen = propios[0]!.codigo;
  }
  const descOrigen = await validar(frame, 'PlanOrigen', planOrigen, 'el plan de origen');

  // 5. Plan de destino: el que se pidió, o el vigente de la carrera.
  let planDestino = pedido.planDestino;
  if (!planDestino) {
    const carrera = await carreraDestino(frame, pedido.destino!);
    await validar(frame, 'CarreraDestino', carrera.codigo, 'la carrera');
    const planes = await lupa(frame, 'PlanDestino');
    const vigentes = planes.filter((p) => p.visible && !p.hasta);
    if (vigentes.length !== 1) throw new ErrorDeUso(planes.length ? `${carrera.nombre} tiene más de un plan. Pasá el de destino: ${lista(planes)}.` : `PIA no muestra planes para ${carrera.nombre}.`);
    planDestino = vigentes[0]!.codigo;
  }
  const descDestino = await validar(frame, 'PlanDestino', planDestino, 'el plan de destino');

  // 6. Buscar: la grilla, o el error que PIA muestre arriba.
  await frame.locator('[id$="ContentPlaceHolder1_btnBuscar"]').click({ timeout: PASO_MS });
  await frame.waitForFunction(([g, m]) => !!document.querySelector(g!) || !!document.querySelector(m!)?.textContent?.trim(), [GRILLA, '[id$="_valMensaje"]'], { timeout: PASO_MS });
  const r = parseSimulacion(await frame.content());
  if (!r.anios.length) throw new ErrorDeUso(`PIA no devolvió la simulación${r.mensaje ? `: ${r.mensaje}` : '.'}`);
  const carreraDe = async (c: string) => clean(await frame.locator(DESC(c)).textContent().catch(() => null));
  return {
    origen: { carrera: await carreraDe('CarreraOrigen'), plan: `${planOrigen} ${descOrigen}`.trim() },
    destino: { carrera: await carreraDe('CarreraDestino'), plan: `${planDestino} ${descDestino}`.trim() },
    aviso, ...r,
  };
}
