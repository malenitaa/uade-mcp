// Códigos con V (carreras y materias online) y planes de siete cifras (dobles titulaciones): los
// usa UADE y están en el mapa de planes del propio MCP, así que las tools los tienen que aceptar.
// Todo sintético, sin red.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PLANES } from '../src/sources/planuade/planes.js';
import { parseCorrelativas } from '../src/sources/webcampus/correlativas.js';
import { levantar, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

let s: Simulada;
let tools: { name: string; inputSchema: { properties?: Record<string, { pattern?: string }> } }[];
beforeAll(async () => { s = await levantar(); tools = (await s.client.listTools()).tools as never; });
afterAll(() => s.cerrar());

const patron = (tool: string, arg: string) => new RegExp(tools.find((t) => t.name === tool)!.inputSchema.properties![arg]!.pattern!);
const PARAMETROS_DE_PLAN = [
  ['webcampus_transcript', 'plan'], ['uade_eligible_subjects', 'plan'], ['planuade_import_transcript', 'plan'],
  ['pia_equivalence_simulation', 'destinationPlan'], ['pia_equivalence_simulation', 'originPlan'],
] as const;

describe('parámetros de plan', () => {
  it.each(PARAMETROS_DE_PLAN)('%s acepta en %s todos los planes del mapa', (tool, arg) => {
    expect(Object.keys(PLANES).filter((p) => !patron(tool, arg).test(p))).toEqual([]);
  });

  it.each(PARAMETROS_DE_PLAN)('%s sigue rechazando en %s lo que no tiene forma de plan', (tool, arg) => {
    const rechazados = ['', 'VV10523', 'v10523', '105V23', '13121 ', '13.121', '../13121', '13121&x=1'];
    expect(rechazados.filter((p) => patron(tool, arg).test(p))).toEqual([]);
  });

  it('un plan con V que no es de la persona no devuelve datos de otra carrera', async () => {
    const r = await s.llamar('webcampus_transcript', { plan: 'V10523' });
    expect(r.isError).toBe(true);
    expect(r.texto).toContain('No existe el plan V10523');
  });
});

describe('plan con V en la página de correlativas', () => {
  const pagina = (titulo: string) => `<table id="ctl00_ContentPlaceHolderMain_tbl_Materias"><tbody><tr><td class="TablaTitFACU1" colspan="3">${titulo}</td></tr><tr><td class="materias2"><span>3.1.024</span></td><td class="materias"><span>Matemática Discreta</span></td><td></td></tr></tbody></table>`;

  it.each([['V10523'], ['2218325'], ['13121']])('lee el plan %s', (plan) => {
    expect(parseCorrelativas(pagina(`- Plan: ${plan} - Año: 2023`)).plan).toBe(plan);
  });
});

describe('código de materia con V, como los que devuelve webcampus_exam_schedule', () => {
  it('webcampus_course_program lo toma como código y pide el programa virtual de esa materia', async () => {
    const r = await s.llamar('webcampus_course_program', { subject: 'V3.1.024' });
    expect(r.texto).not.toContain('no está en tu plan');
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ codigo: '3.1.024', modalidad: 'virtual' });
    expect(s.pedidos.filter((p) => p.includes('DownloadPrograma'))).toEqual([expect.stringContaining('IdMateria=3.1.024&VieneDe=P&EsVirtual=True')]);
  });

  it('con modality presencial, el código con V pide el programa presencial', async () => {
    const r = await s.llamar('webcampus_course_program', { subject: 'V3.1.024', modality: 'presencial' });
    expect(r.data).toMatchObject({ codigo: '3.1.024', modalidad: 'presencial' });
  });

  it('sin V y sin modality sigue pidiendo el presencial', async () => {
    const r = await s.llamar('webcampus_course_program', { subject: '3.1.024' });
    expect(r.data).toMatchObject({ codigo: '3.1.024', modalidad: 'presencial' });
  });
});
