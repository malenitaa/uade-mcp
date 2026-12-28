// El cronograma de previos escribe algunos códigos con letra (V1.1.083, la variante online); el plan los
// trae sin letra o, en una carrera online, puede traerlos con ella.
import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2027-02-01T00:00' }) } }));
// Sin navegador: del recorrido por PIA queda solo el pedido y la confirmación.
const pia = vi.hoisted(() => ({ pedidos: [] as unknown[] }));
vi.mock('../src/sources/pia/navegador-examen.js', () => ({
  llevarAFinalExamen: async (_p: unknown, _l: string, pedido: unknown, confirmar: (d: string) => Promise<boolean>) => {
    pia.pedidos.push(pedido);
    await confirmar('Clase de PIA');
    throw new Error('No se confirmó.');
  },
}));
import { registerPiaTools } from '../src/tools/pia.js';

const mesa = (codigo: string, fecha: string, clase: string) => ({ sede: 'SEDE UNO', codigo, materia: 'MATERIA UNO', fecha, hora: '18:30', aula: null, clase, docentes: [] });
const ONLINE = mesa('V9.9.083', '2027-03-02', '20002');
const PRESENCIAL = mesa('9.9.083', '2027-03-04', '20003');

type Salida = { content: { text?: string }[]; isError?: boolean };
function armar({ examenes = [ONLINE], plan = '9.9.083', situacion = 'final_pendiente', anteriores = [] as string[], regularizada = null as string | null } = {}) {
  const tools = new Map<string, (a: object, extra: object) => Promise<Salida>>();
  const dialogos: string[] = [];
  const server = {
    registerTool: (n: string, _c: unknown, h: never) => { tools.set(n, h); },
    server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput: async ({ message }: { message: string }) => { dialogos.push(message); return { action: 'decline' }; } },
  } as unknown as McpServer;
  const wc = {
    historial: async () => ({ materias: [{ codigo: plan, nombre: 'MATERIA UNO', situacion, fechaRegularizacion: regularizada, vencimientoRegularidad: null }] }),
    correlativas: async () => ({ plan: '1', materias: [{ codigo: plan, nombre: 'MATERIA UNO', anio: null, cuatrimestre: null, anteriores }] }),
    examenesPrevios: async () => ({ filtro: '', examenes }),
  };
  const insc = { ventanas: async () => [{ tipo: 'examenes', nombre: 'Previos', abierta: true, desde: null, hasta: null, link: 'https://pia.uade.edu.ar/x' }] };
  registerPiaTools(server, new Set(['pia.leer', 'pia.carrito']) as never, wc as never, insc as never, {} as never, async () => {}, async () => ({}) as never);
  const llamar = async (tool: string, subject: string) => (await tools.get(tool)!({ kind: 'exam', subject }, { signal: new AbortController().signal })).content[0]!.text!;
  return { dialogos, preparar: (s: string) => llamar('pia_prepare_enrollment', s), agregar: (s: string) => llamar('pia_add_to_cart', s) };
}

describe('pia_prepare_enrollment con el código del cronograma', () => {
  it.each(['9.9.083', 'V9.9.083'])('el plan dice %s: con V y sin V sale el mismo examen, con el código del cronograma', async (plan) => {
    const { preparar } = armar({ plan });
    const conLetra = await preparar('V9.9.083');
    expect(conLetra).toContain('02/03/2027 18:30');
    expect(conLetra).toContain('MATERIA UNO (V9.9.083)');
    expect(await preparar('9.9.083')).toBe(conLetra);
  });

  it.each(['9.9.083', 'V9.9.083'])('pedida como %s, con mesa presencial y online se ven las dos, cada una con su código', async (pedido) => {
    const r = await armar({ examenes: [ONLINE, PRESENCIAL] }).preparar(pedido);
    expect(r).toContain('V9.9.083 · SEDE UNO · 02/03/2027 18:30 · clase 20002; 9.9.083 · SEDE UNO · 04/03/2027 18:30 · clase 20003');
  });

  it('con V también se respeta lo que impide rendir y el aviso de regularidad vencida', async () => {
    expect(await armar({ anteriores: ['9.9.001'] }).preparar('V9.9.083')).toContain('faltan aprobar 9.9.001');
    expect(await armar({ situacion: 'aprobada' }).preparar('V9.9.083')).toContain('figura como aprobada');
    expect(await armar({ regularizada: '2020-07-01' }).preparar('V9.9.083')).toContain('habría vencido');
  });

  it.each(['9.9.500', 'V9.9.500'])('%s no está en el plan y lo dice', async (pedido) => {
    expect(await armar().preparar(pedido)).toContain(`no podés rendir ${pedido}: no está en tu plan`);
  });
});

it('pia_add_to_cart acepta el código con V hasta la confirmación y se lo pasa a PIA tal como se pidió', async () => {
  const { agregar, dialogos } = armar();
  await agregar('V9.9.083');
  expect(dialogos).toHaveLength(1);
  expect(dialogos[0]).toContain('MATERIA UNO (V9.9.083)');
  expect(pia.pedidos).toEqual([{ codigo: 'V9.9.083', clase: undefined }]);
});
