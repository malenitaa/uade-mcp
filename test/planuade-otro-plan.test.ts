// planuade_import_transcript con un plan de destino (#209): la simulación de PIA cruzada con el
// historial. Todo sintético; los planes 13121 y 1621 son reales porque el mapa de Plan UADE los necesita.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseSimulacion, type MateriaSimulada, type PedidoSimulacion, type ResultadoSimulacion } from '../src/sources/pia/equivalencias.js';
import type { MateriaHistorial } from '../src/sources/webcampus/parse.js';
import { buildImportLink } from '../src/sources/planuade/link.js';
import { registerPiaTools } from '../src/tools/pia.js';
import { registerPlanUadeTools } from '../src/tools/planuade.js';

const PERMISOS = ['webcampus.leer', 'pia.leer'];

const cursada = (codigo: string, situacion: MateriaHistorial['situacion'], resto: Partial<MateriaHistorial> = {}): MateriaHistorial => ({
  codigo, nombre: `ORIGEN ${codigo}`, horas: 68, anio: 'PRIMER AÑO', situacion, situacionTexto: '', nota: null, notaTexto: null,
  fechaAprobacion: null, fechaRegularizacion: null, vencimientoRegularidad: null, intentos: [], ...resto,
});
const simulada = (codigo: string, estado: MateriaSimulada['estado'], origen?: string, condicion = ''): MateriaSimulada => ({
  orden: 1, codigo, materia: `DESTINO ${codigo}`, estado, origen: origen ? { codigo: origen, materia: `ORIGEN ${origen}`, regla: null } : null,
  condicion, coloquio: '', soloPlanConjunto: '', informacionInterna: '',
});

const HISTORIAL = [
  cursada('9.9.101', 'aprobada', { nota: 9, fechaAprobacion: '2028-12-15' }),
  cursada('9.9.102', 'equivalencia'),
  cursada('9.9.103', 'cursando'),
  cursada('9.9.104', 'final_pendiente', { fechaRegularizacion: '2029-12-02' }),
  cursada('9.9.105', 'sin_cursar'),
  cursada('9.9.106', 'aprobada', { nota: 7 }), // PIA todavía no la toma
  cursada('9.9.107', 'aprobada', { nota: 8 }), // ninguna materia de destino la usa
  cursada('9.8.209', 'aprobada', { nota: 6 }), // tampoco se usa, y su código es el de una de destino que PIA no reconoce
  cursada('9.9.108', 'sin_cursar'), // PIA ya la reconoce y el historial todavía no la muestra
];
const MATERIAS = [
  simulada('9.8.201', 'reconocida', '9.9.101', 'APROBADA'),
  simulada('9.8.202', 'reconocida', '9.9.102', 'APROBADA'),
  simulada('9.8.212', 'reconocida', '9.9.102', 'APROBADA'), // la misma de origen cubre dos
  simulada('9.8.203', 'pendiente', '9.9.103', 'NO APROBADA'),
  simulada('9.8.204', 'pendiente', '9.9.104', 'NO APROBADA'),
  simulada('9.9.105', 'pendiente', '9.9.105'),
  simulada('9.8.206', 'pendiente', '9.9.106', 'NO APROBADA'),
  simulada('9.8.208', 'reconocida', '9.9.108', 'APROBADA'),
  simulada('9.8.209', 'sin_equivalencia'),
];

function armar(permisos = PERMISOS, simulacion: Partial<ResultadoSimulacion> = {}) {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; }, server: {} };
  const historial = vi.fn(async (_plan?: string) => ({ carrera: 'LIC. FICTICIA', plan: '13121', promedio: null, materias: HISTORIAL }));
  const simular = vi.fn(async (_p: PedidoSimulacion): Promise<ResultadoSimulacion> => ({
    origen: { carrera: 'LIC. FICTICIA', plan: '13121 LIC. FICTICIA 18/08/2021' }, destino: { carrera: 'ING. FICTICIA', plan: '1621 ING. FICTICIA 02/11/2020' },
    anios: [{ anio: 'PRIMER AÑO', materias: MATERIAS }], mensaje: null, aviso: 'CARTEL FICTICIO', ...simulacion,
  }));
  const abrir = vi.fn(async (_url: string) => {});
  registerPlanUadeTools(server as never, new Set(permisos) as never, { historial } as never, abrir, simular);
  const llamar = async (a: Record<string, unknown>) => {
    const r = await tools.planuade_import_transcript!({ open: true, ...a });
    return { ...r, texto: r.content[0]!.text };
  };
  return { llamar, historial, simular, abrir, server, tools };
}
const decodificar = (url: string) => JSON.parse(Buffer.from(new URL(url).hash.slice('#importar='.length), 'base64url').toString('utf8'));

describe('Plan UADE con el plan de otra carrera (#209)', () => {
  it('abre el plan de destino con los códigos de destino, la nota de la de origen y los estados', async () => {
    const t = armar();
    const r = await t.llamar({ destinationPlan: '1621' });
    expect(r.isError).toBeFalsy();
    expect(t.abrir).toHaveBeenCalledTimes(1);
    const url = t.abrir.mock.calls[0]![0];
    expect(new URL(url).pathname).toBe('/fain');
    const p = decodificar(url);
    expect(p.plan).toBe('1621');
    expect(p.materias).toEqual([
      { id: '9.8.201', st: 'approved', nota: 9, desde: '2028-12-15' },
      { id: '9.8.202', st: 'approved', nombre: 'DESTINO 9.8.202' }, // equivalencia externa: sin nota
      { id: '9.8.212', st: 'approved', nombre: 'DESTINO 9.8.212' },
      { id: '9.8.203', st: 'cursando' },
      { id: '9.8.204', st: 'pending', desde: '2029-12-02' },
      { id: '9.8.208', st: 'approved', nombre: 'DESTINO 9.8.208' }, // la reconoce PIA: aprobada, sin inventar la nota
      { id: '9.9.107', st: 'approved', nombre: 'ORIGEN 9.9.107', nota: 8 }, // posible optativa: Plan UADE decide si la ubica
    ]);
  });

  it('la respuesta lista lo que queda sin marcar y dice que es una simulación', async () => {
    const d = JSON.parse((await armar().llamar({ destination: 'ficticia' })).texto);
    expect(d.incluye).toEqual({ aprobadas: 4, conNota: 1, finalesPendientes: 1, cursando: 1 }); // sin contar las posibles optativas
    expect(d.sinMarcar.faltaAprobarLaDeOrigen).toEqual([
      '9.9.105 DESTINO 9.9.105',
      '9.8.206 DESTINO 9.8.206 ← 9.9.106 ORIGEN 9.9.106 (aprobada en tu historial, PIA todavía no la reconoce)',
    ]);
    expect(d.sinMarcar.sinEquivalencia).toEqual(['9.8.209 DESTINO 9.8.209']);
    expect(d.aprobadasQueNoCuentan).toEqual(['9.9.107 ORIGEN 9.9.107', '9.8.209 ORIGEN 9.8.209']);
    expect(d.nota).toMatch(/simulación/);
    expect(d.cartelDePia).toBe('CARTEL FICTICIO');
    expect(d.aviso).toBeTruthy();
  });

  it('el aviso de PIA (tabla que puede estar incompleta) llega en la respuesta', async () => {
    const d = JSON.parse((await armar(PERMISOS, { mensaje: 'EN ACTUALIZACIÓN' }).llamar({ destinationPlan: '1621' })).texto);
    expect(d.avisoDePia).toBe('EN ACTUALIZACIÓN');
  });

  it('pasa el destino y el plan de origen a la simulación, y con open=false devuelve el link sin abrirlo', async () => {
    const t = armar();
    const d = JSON.parse((await t.llamar({ plan: '13121', destination: 'informática', open: false })).texto);
    expect(t.historial).toHaveBeenCalledWith('13121');
    expect(t.simular).toHaveBeenCalledWith({ destino: 'informática', planDestino: undefined, planOrigen: '13121' });
    expect(t.abrir).not.toHaveBeenCalled();
    expect(decodificar(d.link).plan).toBe('1621');
  });

  it('sin plan de origen, simula desde el mismo plan del que leyó el historial', async () => {
    const t = armar();
    await t.llamar({ destinationPlan: '1621' });
    expect(t.simular).toHaveBeenCalledWith({ destino: undefined, planDestino: '1621', planOrigen: '13121' });
  });

  it('sin destino no simula nada: carga el plan propio, como siempre', async () => {
    const t = armar(['webcampus.leer']);
    const r = await t.llamar({});
    expect(r.isError).toBeFalsy();
    expect(t.simular).not.toHaveBeenCalled();
    expect(t.abrir.mock.calls[0]![0]).toBe(buildImportLink({ plan: '13121', promedio: null, materias: HISTORIAL }).url);
    expect(r.texto).toContain('Se abrió Plan UADE en tu navegador');
  });

  it('con destino hace falta también el permiso pia.leer', async () => {
    const t = armar(['webcampus.leer']);
    const r = await t.llamar({ destinationPlan: '1621' });
    expect(r.isError).toBe(true);
    expect(r.texto).toContain('pia.leer');
    expect(t.simular).not.toHaveBeenCalled();
    expect(t.abrir).not.toHaveBeenCalled();
  });

  it('no usa la ventana de PIA mientras otra tool la está usando', async () => {
    const t = armar();
    let soltar!: () => void;
    const abierta = new Promise<void>((ok) => { soltar = ok; });
    registerPiaTools(t.server as never, new Set(PERMISOS) as never, {} as never, {} as never, {} as never, () => abierta);
    const otra = t.tools.uade_open_enrollment_site!({});
    const r = await t.llamar({ destinationPlan: '1621' });
    soltar();
    await otra;
    expect(r.isError).toBe(true);
    expect(r.texto).toContain('Hay otra operación en curso');
    expect(t.simular).not.toHaveBeenCalled();
  });

  it('con la grilla que devuelve PIA: marca solo las que reconoce', async () => {
    const grilla = readFileSync(new URL('./fixtures/pia-equivalencias/grilla.html', import.meta.url), 'utf8');
    const t = armar(PERMISOS, parseSimulacion(grilla));
    await t.llamar({ destinationPlan: '1621' });
    expect(decodificar(t.abrir.mock.calls[0]![0]).materias.map((m: { id: string; st: string }) => [m.id, m.st])).toEqual([
      ['9.8.201', 'approved'], ['9.9.102', 'approved'], ['9.8.204', 'pending'], ['9.8.206', 'approved'],
      ['9.9.107', 'approved'], ['9.8.209', 'approved'], // aprobadas que la grilla no usa: posibles optativas
    ]);
  });
});
