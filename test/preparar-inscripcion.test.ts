// pia_prepare_enrollment para una clase: hasta cuándo hay baja sale de las ventanas ya leídas, y el
// costo, que la respuesta no trae, no se promete. Datos sintéticos, sin red.
import { describe, expect, it } from 'vitest';
import type { VentanaInscripcion } from '../src/sources/inscripciones/index.js';
import { resumenClase } from '../src/sources/pia/alta.js';
import { registerPiaTools } from '../src/tools/pia.js';

const ventana = (nombre: string, tipo: VentanaInscripcion['tipo'], desde: string | null, hasta: string | null, abierta = false): VentanaInscripcion => ({ sede: null, nombre, tipo, abierta, desde, hasta });
const materias = ventana('Materias', 'inscripcion', '2099-01-01', '2099-02-01', true);
const bajas = ventana('Bajas 1er Cuatrimestre', 'bajas_o_cambios', '2099-02-02T12:00', '2099-03-30');
const bajasMri = ventana('Bajas Cursos Intensivos', 'bajas_o_cambios', '2099-02-10', '2099-02-20');
const oferta = async () => [{ codigo: '9.9.001', materia: 'MATERIA FICTICIA', sede: 'CENTRO', clase: '1111', regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE', anio: '', dias: ['L'], horario: '18:30 - 22:30', desde: '2099-03-15', hasta: '2099-07-05', regimenAprobacion: null }];
const resumen = (...ventanas: VentanaInscripcion[]) => resumenClase({ ventanas: async () => ventanas, oferta }, '9.9.001', '1111');

describe('hasta cuándo se puede dar de baja una clase', () => {
  it('con una ventana de bajas publicada, dice cuándo cierra', async () => {
    expect(await resumen(materias, bajas)).toContain('Ventanas de bajas o cambios publicadas: Bajas 1er Cuatrimestre (del 02/02/2099 12:00 al 30/03/2099).');
  });
  it('con varias, las nombra a todas con su fecha, sin elegir una', async () => {
    expect(await resumen(materias, bajas, bajasMri)).toContain('Bajas 1er Cuatrimestre (del 02/02/2099 12:00 al 30/03/2099); Bajas Cursos Intensivos (del 10/02/2099 al 20/02/2099).');
  });
  it('sin ninguna, lo dice, y no toma otra ventana por la de bajas', async () => {
    const r = await resumen(materias, ventana('Exámenes previos', 'examenes', '2099-01-05', '2099-01-25', true));
    expect(r).toContain('No hay ninguna ventana de bajas publicada ahora');
    expect(r).not.toContain('25/01/2099');
  });
});

it('la tool trae la fecha de baja que promete, y no promete un costo', async () => {
  type Tool = { descripcion: string; cb: (a: object) => Promise<{ content: { text: string }[] }> };
  const tools: Record<string, Tool> = {};
  const server = { registerTool: (n: string, c: { description: string }, cb: never) => { tools[n] = { descripcion: c.description, cb }; }, server: {} };
  registerPiaTools(server as never, new Set(['pia.leer']) as never, { oferta } as never, { ventanas: async () => [materias, bajas], linkProgramacion: async () => '/x' } as never);
  const { descripcion, cb } = tools.pia_prepare_enrollment!;
  const texto = (await cb({ kind: 'class', subject: '9.9.001', classNumber: '1111' })).content[0]!.text;
  expect(descripcion).toContain('until when it can be withdrawn');
  expect(texto).toContain('30/03/2099');
  // La respuesta no trae montos: la descripción lo dice y manda a donde están.
  expect(texto).not.toMatch(/\$\s?\d/);
  expect(descripcion).not.toMatch(/would cost|how much/i);
  expect(descripcion).toMatch(/does not give the amount.*uade_tuition.*final screen/i);
});
