// uade_academic_calendar con query de varias materias (#100): cada materia pedida que está en la
// lista vuelve, o la respuesta dice que quedaron apariciones afuera. Sin red: todo sintético.
import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: { corto: 1, medio: 1, dia: 1, semana: 1, mes: 1 }, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2027-02-01T00:00' }) } }));
type Salida = { content: { type: string; text?: string }[]; isError?: boolean };
const tools = new Map<string, (a: Record<string, unknown>) => Promise<Salida>>();
const server = { registerTool: (n: string, _c: unknown, h: never) => { tools.set(n, h); }, server: {} } as unknown as McpServer;
const llamar = async (n: string, a: Record<string, unknown> = {}) => (await tools.get(n)!(a)).content[0]!.text!;

import { registerCalendarioTools } from '../src/tools/calendario.js';
const MATERIAS: [string, string][] = [
  ['1.1.011', 'GERENCIA DE OPERACIONES'], ['1.2.003', 'INTRODUCCIÓN AL MARKETING'], ['1.2.015', 'COMERCIO INTERNACIONAL I'], ['1.2.017', 'LOGÍSTICA INTERNACIONAL I'],
  ['1.2.018', 'LOGÍSTICA INTERNACIONAL II'], ['1.2.080', 'PLATAFORMAS Y NEGOCIOS WEB'], ['1.2.082', 'COMUNICACIÓN MULTIMEDIAL'], ['1.3.013', 'CONTABILIDAD GERENCIAL'],
  ['1.3.027', 'INTRODUCCIÓN AL RÉGIMEN IMPOSITIVO'], ['1.3.070', 'TÓPICOS CONTABLES AVANZADOS'], ['1.4.003', 'MACROECONOMÍA'], ['1.4.147', 'SISTEMA FINANCIERO DOMÉSTICO'],
  ['2.1.039', 'INTRODUCCIÓN A LAS RELACIONES INTERNACIONALES'], ['2.1.084', 'FILOSOFÍA Y ÉTICA'], ['2.1.147', 'HISTORIA ARGENTINA CONTEMPORÁNEA'], ['2.1.172', 'LENGUAJE, LÓGICA Y ARGUMENTACIÓN'],
  ['2.3.012', 'INTRODUCCIÓN A LOS SISTEMAS JURÍDICOS'], ['2.3.167', 'RÉGIMEN DEL TRABAJO Y LA SEGURIDAD SOCIAL'], ['2.5.003', 'ESTRATEGIA Y NEGOCIACIÓN'], ['3.1.024', 'MATEMÁTICA DISCRETA'],
  ['3.1.046', 'CÁLCULO I'], ['4.1.015', 'GESTIÓN DE LAS ORGANIZACIONES'], ['4.7.006', 'DIRECCIÓN ESTRATÉGICA INTERNACIONAL'], ['4.8.021', 'FOTOGRAFÍA DIGITAL'],
];
let n = 1000;
const fila = ([c, m]: [string, string], turno: string) => `MONSERRAT ${++n} ${c} ${m} ${turno} 25/01/2027 23/02/2027 08:15 - 12:15 Lunes - Martes - Miercoles - Jueves 03/03/2027`;
// Cada materia en tres turnos: 72 filas, unos 10.000 caracteres (el tope por PDF es 20.000).
const LISTA = 'Sede Clase Código Materia Turno Horario Desde Hasta Dias De Cursada Fecha final ' + MATERIAS.flatMap((m) => ['MAÑANA', 'TARDE', 'NOCHE'].map((t) => fila(m, t))).join(' ');
registerCalendarioTools(server, new Set(['webcampus.leer']) as never, { documentos: async () => [{ url: 'https://dre.uade.edu.ar/m.pdf', nombre: 'CV Monserrat', nivel: 2, texto: LISTA }] } as never);

describe('cronogramas con query', () => {
  it.each([
    ['Matemática Discreta', ['3.1.024']],
    ['Introducción al Régimen Impositivo, Dirección Estratégica Internacional', ['1.3.027', '4.7.006']],
    ['Gerencia de Operaciones, Introducción al Marketing, Comercio Internacional I, Filosofía y Ética', ['1.1.011', '1.2.003', '1.2.015', '2.1.084']],
    ['Comercio Internacional I, Macroeconomía, Historia Argentina Contemporánea', ['1.2.015', '1.4.003', '2.1.147']],
    ['Gerencia de Operaciones, Logística Internacional I, Sistema Financiero Doméstico, Matemática Discreta', ['1.1.011', '1.2.017', '1.4.147', '3.1.024']],
  ])('%s: vuelve cada materia pedida, o se dice que se cortó', async (query, codigos) => {
    const r = await llamar('uade_academic_calendar', { topic: 'inscripciones', query });
    const faltan = codigos.filter((c) => !r.includes(c));
    if (faltan.length) expect(r, `faltan ${faltan.join(', ')} y la respuesta no avisa que se cortó`).toMatch(/recort|se cort[óo]|hay más/i);
  });
});
