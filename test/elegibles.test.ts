// #118: las materias que dependen de lo que la persona cursa ahora no se pierden de la respuesta de
// uade_eligible_subjects. Salen en un grupo propio, separado de las que ya puede cursar.
import { describe, expect, it, vi } from 'vitest';

// Carpeta de datos temporal, copia local apagada y llavero de mentira: nada real se toca.
vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-elegibles-'));
  process.env.UADE_MCP_CACHE = '0';
  process.env.UADE_MCP_AVISO_VERSION = '0';
});
vi.mock('@napi-rs/keyring', () => ({ Entry: class { getPassword() { return null; } setPassword() {} deletePassword() { return true; } } }));

import { registerElegibilidadTools } from '../src/tools/inscripciones.js';

// Plan sintético de 5 materias: una aprobada, una en curso, una sin correlativas, una que depende de
// la que está en curso y una que depende de esa última.
const m = (codigo: string, nombre: string, anteriores: string[] = []) => ({ codigo, nombre, anio: '1° Año', cuatrimestre: null, anteriores });
const plan = { plan: '1', materias: [m('9.9.001', 'BASE'), m('9.9.002', 'EN CURSO', ['9.9.001']), m('9.9.003', 'DEPENDE DE LA QUE CURSA', ['9.9.002']), m('9.9.004', 'SIN CORRELATIVAS'), m('9.9.005', 'DEPENDE DE LA ANTERIOR', ['9.9.003'])] };
const historial = [['9.9.001', 'aprobada'], ['9.9.002', 'cursando'], ['9.9.004', 'sin_cursar']].map(([codigo, situacion]) => ({ codigo, nombre: codigo, situacion }));
const wc = { historial: async () => ({ carrera: 'LIC. DE PRUEBA', materias: historial }), correlativas: async () => plan, ofertaMaterias: async () => [{ codigo: '9.9.003', nombre: 'DEPENDE DE LA QUE CURSA' }] };

type R = { content: { type: string; text: string }[] };
let descripcion = '';
let tool!: (a: Record<string, unknown>) => Promise<R>;
const server = { registerTool: (_n: string, cfg: { description: string }, cb: never) => { descripcion = cfg.description; tool = cb; } };
registerElegibilidadTools(server as never, new Set(['webcampus.leer']) as never, wc as never, { linkProgramacion: async () => '/x' } as never);
const elegibles = async () => JSON.parse((await tool({})).content[0]!.text);
const codigos = (lista: { codigo: string }[] = []) => lista.map((x) => x.codigo);

describe('uade_eligible_subjects', () => {
  it('cada materia no aprobada del plan sale en alguna lista', async () => {
    const d = await elegibles();
    const listadas = [...codigos(d.podesRendir), ...codigos(d.rendirBloqueadas), ...codigos(d.podesCursar), ...codigos(d.cursarConCorrelativasRegularizadas), ...codigos(d.siAprobasLoQueEstasCursando), ...codigos(d.cursarBloqueadas), ...(d.cursando as string[]).map((c) => c.split(' ')[0])];
    expect(listadas.sort()).toEqual(['9.9.002', '9.9.003', '9.9.004', '9.9.005']);
  });

  it('la que depende de lo que cursa ahora sale en siAprobasLoQueEstasCursando, con la materia de la que depende y si se dicta', async () => {
    const d = await elegibles();
    expect(d.siAprobasLoQueEstasCursando).toEqual([{ codigo: '9.9.003', nombre: 'DEPENDE DE LA QUE CURSA', anio: '1° Año', depende: ['9.9.002 EN CURSO (cursando)'], seDicta: true }]);
  });

  it('esa materia no sale entre las que ya puede cursar, y la nota dice que todavía no está habilitada', async () => {
    const d = await elegibles();
    expect(codigos(d.podesCursar)).toEqual(['9.9.004']);
    expect(codigos(d.cursarConCorrelativasRegularizadas)).toEqual([]);
    expect(codigos(d.cursarBloqueadas)).toEqual(['9.9.005']);
    expect(d.nota).toMatch(/siAprobasLoQueEstasCursando.*todavía no/);
  });

  it('la descripción de la tool nombra el grupo', () => {
    expect(descripcion).toMatch(/depend on what the student is taking now/);
  });
});
