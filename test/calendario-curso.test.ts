import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2027-02-01T00:00' }) } }));
import { parsePlanificacion } from '../src/sources/webcampus/parse.js';
import { registerWebCampusTools } from '../src/tools/webcampus.js';
import { UNTRUSTED_NOTE } from '../src/untrusted.js';

// El calendario de un curso con una clase por texto, tal como lo cargó el docente.
async function calendario(textos: string[], allClasses = false) {
  const filas = textos.map((t) => `<tr class="celda_cursada_desplegada"><td>05/04/2027</td><td>LUNES</td><td>08:00 - 11:00</td><td>Z1</td><td>1</td><td>S</td><td>S</td><td>${t}</td></tr>`).join('');
  const html = `<table class="cursada_celdas"><tr class="tr_ancho"><td>Clase: 2222 - MATERIA</td></tr>${filas}</table>`;
  const tools = new Map<string, (a: object) => Promise<{ content: { text: string }[] }>>();
  const server = { registerTool: (n: string, _c: unknown, h: never) => { tools.set(n, h); }, server: {} } as unknown as McpServer;
  registerWebCampusTools(server, new Set(['webcampus.leer']) as never, { planificacion: async () => parsePlanificacion(html) } as never);
  return JSON.parse((await tools.get('webcampus_course_calendar')!({ idAula: '1', allClasses })).content[0]!.text);
}
const COMUN = { fecha: '05/04/2027', dia: 'LUNES', horario: '08:00 - 11:00', aula: 'Z1', sede: 'S' };

describe('calendario del curso', () => {
  it('lo que no reconoce sale con el texto del docente y el aviso de contenido de terceros', async () => {
    const r = await calendario(['ENTREGA TP 1', '1ER PARCIAL']);
    expect(r.materias[0].actividades).toEqual([
      { ...COMUN, actividad: 'otra', texto: 'ENTREGA TP 1' },
      { ...COMUN, actividad: 'otra', texto: '1ER PARCIAL' },
    ]);
    expect(r.aviso).toBe(UNTRUSTED_NOTE);
  });

  it('las conocidas siguen saliendo como hasta ahora, sin texto ni aviso', async () => {
    const r = await calendario(['CURSADA', 'EVALUACION', 'RECUPERATORIO', 'EXAMEN FINAL'], true);
    expect(r.materias[0].actividades).toEqual(['cursada', 'evaluacion', 'recuperatorio', 'examen_final'].map((actividad) => ({ ...COMUN, actividad })));
    expect(r).not.toHaveProperty('aviso');
  });

  it('una celda vacía sale como "otra", sin texto ni aviso', async () => {
    const r = await calendario(['']);
    expect(r.materias[0].actividades).toEqual([{ ...COMUN, actividad: 'otra' }]);
    expect(r).not.toHaveProperty('aviso');
  });
});
