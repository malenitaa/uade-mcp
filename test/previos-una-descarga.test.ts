// Los cronogramas de previos se bajan una sola vez, sin importar por qué materia se pregunte.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import writeXlsxFile from 'write-excel-file/node';
// La copia local de verdad, pero en una carpeta temporal y con la clave en memoria.
const copia = vi.hoisted(() => ({ actual: null as unknown, ahora: 0 }));
vi.mock('../src/cache/cache.js', async (original) => ({ ...(await original<object>()), get cache() { return copia.actual; } }));
import { registerPiaTools } from '../src/tools/pia.js';
import { registerWebCampusTools } from '../src/tools/webcampus.js';
import { WebCampus } from '../src/sources/webcampus/index.js';
import { SessionExpiredError } from '../src/net/session.js';

const HORA = 60 * 60 * 1000;
const excel = async (fecha: string) => new Uint8Array(await (writeXlsxFile([
  ['SEDE', 'CÓDIGO', 'MATERIA', 'FECHA', 'HORARIO', 'AULA', 'CLASE', 'DOCENTES'],
  ...['9.9.001', '9.9.002'].map((c, i) => ['SEDE UNO', c, `MATERIA ${c}`, fecha, '12:30', 'A/C', `2000${i}`, '']),
].map((f) => f.map((value) => ({ value }))) as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());
const novdic = await excel('03/12/2026'), febmar = await excel('02/03/2027');

type Salida = { content: { text: string }[]; isError?: boolean };
let pedidos: string[], vencida: boolean, rota: boolean, situacion: string;
let llamar: (tool: string, args?: object) => Promise<Salida>;
const consultar = async (query?: string) => JSON.parse((await llamar('webcampus_exam_schedule', { query })).content[0]!.text);

beforeEach(async () => {
  pedidos = []; vencida = false; rota = false; situacion = 'final_pendiente'; copia.ahora = Date.parse('2026-12-21T12:00:00Z');
  const { Cache } = await vi.importActual<typeof import('../src/cache/cache.js')>('../src/cache/cache.js');
  let clave: Buffer | null = null;
  copia.actual = new Cache(join(mkdtempSync(join(tmpdir(), 'uade-previos-')), 'cache.enc'), { get: () => clave, set: (k) => { clave = k; }, delete: () => { clave = null; } }, true, () => copia.ahora);
  const wc = new WebCampus({ get: async (p: string) => {
    pedidos.push(p);
    if (vencida) throw new SessionExpiredError('WebCampus');
    if (p.endsWith('.xlsx')) {
      if (rota && p.includes('novdic')) throw new Error('UADE no respondió');
      return { html: '', bytes: p.includes('novdic') ? novdic : febmar };
    }
    const id = /[?&]Id=(\d)/.exec(p)?.[1];
    return { html: id ? `<h3>Exámenes Previos</h3><a href="/DocsDownload/Novedades/${id}_1_${id === '1' ? 'novdic26' : 'febmar27'}.xlsx">Previos</a>`
      : '<a href="Novedades.aspx?Id=1&EsDC=False">a</a><a href="Novedades.aspx?Id=2&EsDC=False">b</a>' };
  } } as never);
  wc.historial = async () => {
    if (vencida) throw new SessionExpiredError('WebCampus');
    return { materias: ['9.9.001', '9.9.002'].map((codigo) => ({ codigo, nombre: `MATERIA ${codigo}`, situacion, fechaRegularizacion: null, vencimientoRegularidad: null })) } as never;
  };
  wc.correlativas = async () => ({ plan: '1', materias: ['9.9.001', '9.9.002'].map((codigo) => ({ codigo, nombre: `MATERIA ${codigo}`, anio: null, cuatrimestre: null, anteriores: [] })) }) as never;
  const tools = new Map<string, (a: object) => Promise<Salida>>();
  const server = { registerTool: (n: string, _c: unknown, h: never) => { tools.set(n, h); }, server: {} } as unknown as McpServer;
  registerWebCampusTools(server, new Set(['webcampus.leer']) as never, wc);
  registerPiaTools(server, new Set(['pia.leer']) as never, wc, { ventanas: async () => [{ tipo: 'examenes', nombre: 'Previos', abierta: true, desde: null, hasta: null }] } as never, {} as never);
  llamar = (tool, args = {}) => tools.get(tool)!(args);
});

describe('una sola descarga de los cronogramas', () => {
  it('otra materia, sin materia o preparar la inscripción no vuelven a pedir novedades ni Excel', async () => {
    expect((await consultar('9.9.001')).examenes).toHaveLength(2);
    expect(pedidos).toHaveLength(6); // dos listados, dos novedades y dos Excel
    expect((await consultar('9.9.002')).examenes.map((e: { codigo: string }) => e.codigo)).toEqual(['9.9.002', '9.9.002']);
    expect(pedidos).toHaveLength(6);
    expect((await consultar()).examenes).toHaveLength(4);
    expect((await llamar('pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' })).content[0]!.text).toContain('02/03/2027');
    expect(pedidos).toHaveLength(6);
  });

  it('se vuelven a pedir a las 12 horas, o a los 10 minutos si algo quedó sin leer', async () => {
    rota = true;
    expect((await consultar('9.9.001')).avisosDeCronogramas).toHaveLength(1);
    rota = false;
    copia.ahora += HORA / 6;
    expect(await consultar('9.9.002')).not.toHaveProperty('avisosDeCronogramas');
    expect(pedidos).toHaveLength(12);
    copia.ahora += 12 * HORA - 1;
    await consultar('9.9.001');
    expect(pedidos).toHaveLength(12);
    copia.ahora += 1;
    await consultar('9.9.001');
    expect(pedidos).toHaveLength(18);
  });

  it('tu situación sale del historial de ahora, aunque el cronograma sea la copia', async () => {
    expect((await consultar('9.9.001')).examenes[0].tuSituacion).toBe('final_pendiente');
    situacion = 'aprobada';
    expect((await consultar('9.9.001')).examenes[0].tuSituacion).toBe('aprobada');
    expect((await consultar()).examenes ?? []).toEqual([]);
  });

  it('con la sesión vencida: sin copia es un error; con copia sale fechada y lo dice, en las dos tools', async () => {
    vencida = true;
    const r = await llamar('webcampus_exam_schedule');
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('uade_login');
    vencida = false;
    await llamar('pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' });
    vencida = true;
    // El cronograma todavía vale; lo que no se pudo releer es el historial.
    const reciente = await consultar('9.9.002');
    expect(reciente.examenes).toHaveLength(2);
    expect(reciente.avisoDeCopia).toMatch(/tu situación.*sesión vencida/);
    copia.ahora += 13 * HORA;
    expect((await consultar('9.9.002')).actualizado).toContain('sesión vencida');
    expect((await llamar('pia_prepare_enrollment', { kind: 'exam', subject: '9.9.001' })).content[0]!.text).toMatch(/cronograma de previos sale de una copia.*sesión vencida/);
  });
});
