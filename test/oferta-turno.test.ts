// #136: las clases de una materia filtradas por turno. Mismo criterio que el planificador y, si no
// queda ninguna, una respuesta que lo dice y cuenta en qué turnos sí. Datos sintéticos.
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.UADE_MCP_CACHE = '0'; process.env.UADE_MCP_AVISO_VERSION = '0'; });

import type { ClaseOfertada } from '../src/sources/webcampus/parse.js';
import { registerInscripcionesTools } from '../src/tools/inscripciones.js';

const COD = '9.9.001';
const clase = (n: string, turno: string, horario: string | null, over: Partial<ClaseOfertada> = {}): ClaseOfertada => ({
  codigo: COD, materia: 'MATERIA DE PRUEBA', sede: 'MONSERRAT', clase: n, regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno,
  anio: '', dias: ['M'], horario, desde: '2099-03-15', hasta: '2099-07-05', regimenAprobacion: null, ...over,
});
const manana = clase('11', 'MAÑANA', '08:00 - 12:00');
const noche = clase('12', 'NOCHE', '18:30 - 22:30', { dias: ['J'] });
const onlineNoche = clase('13', 'ONLINE', '18:30 - 22:00', { sede: 'ONLINE' });
const asincronica = clase('14', 'ONLINE', null, { sede: 'ONLINE', dias: [] });
const intensivo = clase('15', 'INTENSIVO', '07:00 - 17:30', { sede: 'PINAMAR', desde: '2099-01-18', hasta: '2099-01-23' });

function registrar(clases: ClaseOfertada[]) {
  const tools: Record<string, { cfg: { description: string }; cb: (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }> }> = {};
  registerInscripcionesTools({ registerTool: (n: string, cfg: never, cb: never) => { tools[n] = { cfg, cb }; } } as never, new Set(['pia.leer']) as never, { oferta: async () => clases } as never, { linkProgramacion: async () => '/x' } as never);
  const llamar = async (n: string, a: Record<string, unknown>) => {
    const r = await tools[n]!.cb(a);
    expect(r.isError, r.content[0]!.text).toBeFalsy();
    return JSON.parse(r.content[0]!.text);
  };
  return { tools, oferta: (shift?: string) => llamar('webcampus_class_offering', { subject: COD, shift }), planificador: (shift: string) => llamar('webcampus_schedule_planner', { subjects: [COD], shifts: [shift], maxResults: 10 }) };
}
const numeros = (d: { clases?: ClaseOfertada[] }) => (d.clases ?? []).map((c) => c.clase).sort();

describe('webcampus_class_offering por turno (#136)', () => {
  it('una online de 18:30 sale con el turno noche', async () => {
    expect(numeros(await registrar([manana, onlineNoche]).oferta('NOCHE'))).toEqual(['13']);
  });

  it.each(['MAÑANA', 'TARDE', 'NOCHE', 'ONLINE'])('turno %s: las mismas clases que el planificador', async (turno) => {
    const t = registrar([manana, noche, onlineNoche, asincronica, intensivo]);
    const delPlanificador = ((await t.planificador(turno)).combinaciones as { clases: ClaseOfertada[] }[]).map((c) => c.clases[0]!.clase).sort();
    expect(delPlanificador.length).toBeGreaterThan(0); // la asincrónica entra en cualquier turno
    expect(numeros(await t.oferta(turno))).toEqual(delPlanificador);
  });

  it('sin clases en el turno pedido: lo dice y cuenta en qué turnos sí', async () => {
    const d = await registrar([manana, onlineNoche]).oferta('TARDE');
    expect(d.clases).toBeUndefined();
    expect(d.sinClases).toBe('No hay clases de 9.9.001 en el turno tarde. Sí hay en: mañana, online (noche).');
  });

  it('sin clases en ningún turno: lo dice, con filtro y sin filtro', async () => {
    for (const turno of ['NOCHE', undefined]) {
      expect((await registrar([]).oferta(turno)).sinClases).toBe('9.9.001 figura en la programación, pero no tiene clases publicadas en ningún turno.');
    }
  });

  it('un intensivo que queda afuera por el filtro se nombra, haya o no otras clases', async () => {
    const con = await registrar([noche, intensivo]).oferta('NOCHE');
    expect(numeros(con)).toEqual(['12']);
    expect(con.intensivos).toMatch(/PINAMAR.*sin turno/);
    const solo = await registrar([intensivo]).oferta('NOCHE');
    expect(solo.sinClases).toMatch(/^No hay clases de 9\.9\.001 en el turno noche\. Sí hay en: intensivo\.$/);
    expect(solo.intensivos).toMatch(/PINAMAR/);
  });

  // En Costa o Pinamar el intensivo se reconoce por la sede: WebCampus puede publicarlo con turno NOCHE.
  const costaNoche = clase('16', 'NOCHE', '18:30 - 22:30', { sede: 'CAMPUS COSTA ARGENTINA' });

  it('solo un intensivo de Costa a la noche: no dice que no hay a la noche y que sí hay a la noche', async () => {
    const d = await registrar([costaNoche]).oferta('NOCHE');
    expect(d.sinClases).toBe('No hay clases de 9.9.001 en el turno noche. Sí hay en: intensivo.');
    expect(d.intensivos).toMatch(/CAMPUS COSTA ARGENTINA/);
  });

  it('Costa a la noche y semanal a la mañana: en "Sí hay en" va solo la semanal', async () => {
    const d = await registrar([costaNoche, manana]).oferta('NOCHE');
    expect(d.sinClases).toBe('No hay clases de 9.9.001 en el turno noche. Sí hay en: mañana.');
    expect(d.intensivos).toMatch(/CAMPUS COSTA ARGENTINA/);
  });

  it('sin turno pedido salen todas, intensivos incluidos, y sin avisos de más', async () => {
    const d = await registrar([noche, intensivo]).oferta();
    expect(numeros(d)).toEqual(['12', '15']);
    expect(Object.keys(d).sort()).toEqual(['actualizado', 'clases']);
  });

  it('la descripción no manda a pia_prepare_enrollment por el costo (#147)', () => {
    const { description } = registrar([]).tools.webcampus_class_offering!.cfg;
    const frase = description.split(/(?<=\.) /).find((f) => f.includes('pia_prepare_enrollment'))!;
    expect(frase).toMatch(/withdrawal deadline/);
    expect(frase).not.toMatch(/cost/i);
    expect(description).toMatch(/uade_tuition/);
  });
});
