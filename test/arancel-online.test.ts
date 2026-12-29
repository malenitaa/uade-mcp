// uade_tuition y las carreras online: el PDF las publica con un solo valor, aparte de la tabla por
// turno, así que el MCP no tiene su monto. Lo que no puede hacer es mostrar el de la presencial
// como si fuera el de quien cursa online. Todo sintético (carreras y montos inventados), sin red.
import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseAranceles } from '../src/sources/webcampus/aranceles.js';
import { registerSeccionesTools } from '../src/tools/secciones.js';

// La copia local cifrada no se toca desde los tests.
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2030-01-01T00:00' }) } }));

// 40 carreras de relleno (el mínimo que exige el parser), la 131 con versión online (V131) y la 16 sin.
const LETRAS = 'abcdefghijklmnopqrstuvwxyz';
const relleno = Array.from({ length: 40 }, (_, i) => `${200 + i} Lic. en Relleno ${LETRAS[i % 26]!.repeat(4)}${LETRAS[Math.floor(i / 26)]!.repeat(4)}`);
const tabla = (v: string) => 'Cod. Facultad Cod.Carr. Mañana Tarde Noche ' + [...relleno, '16 Ingeniería Ficticia', '131 Lic. en Gestión de la Tecnología Ficticia'].map((f) => `${f} ${v} ${v} ${v}`).join(' ');
const NOTA = 'Los aranceles del Turno Virtual de carreras presenciales serán equivalentes a los aranceles de Turno Mañana de la misma carrera, a excepción de aquellas que tengan su versión ONLINE. En estos casos, el valor del Turno Virtual tendrá el mismo valor que el de la carrera online.';
const FILA_ONLINE = 'V131 Lic. en Gestión de la Tecnología Ficticia (ONLINE)';
// El valor online, pegado a su fila o suelto más adelante (el texto del PDF sale desordenado).
const PDF_PEGADO = `Facultad de Ingeniería - Carreras ${tabla('489.147')} ${FILA_ONLINE} Virtual 390.993 ${tabla('652.034')} ${tabla('137.272')} ${NOTA}`;
const PDF_SUELTO = `Facultad de Ingeniería - Carreras ${tabla('489.147')} ${FILA_ONLINE} Cod.Carr. Mañana Tarde Noche ${tabla('652.034')} Virtual 390.993 ${tabla('137.272')} ${NOTA}`;
const PDF_SIN_FILA_ONLINE = `Facultad de Ingeniería - Carreras ${tabla('489.147')} ${tabla('652.034')} ${tabla('137.272')} ${NOTA}`;

type Carrera = { carrera: string; plan: string; estado: string };
async function tuition(pdf: string, carreras: Carrera[], args: { degree?: string } = {}) {
  let h!: (a: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;
  const fake = { registerTool: (n: string, _c: unknown, cb: typeof h) => { if (n === 'uade_tuition') h = cb; } } as unknown as McpServer;
  registerSeccionesTools(fake, new Set(['webcampus.leer']) as never, { textoCompleto: async () => ({ fuente: 'x', texto: pdf }) } as never, { carreras: async () => carreras } as never);
  const texto = (await h(args)).content[0]!.text;
  return { texto, r: JSON.parse(texto) };
}
const ONLINE: Carrera = { carrera: 'LIC. EN GESTIÓN DE LA TECNOLOGÍA FICTICIA (ONLINE)', plan: 'V13121', estado: 'Activa' };
const PRESENCIAL: Carrera = { carrera: 'LIC. EN GESTIÓN DE LA TECNOLOGÍA FICTICIA', plan: '13121', estado: 'Activa' };
// Los montos de la presencial 131 en las tres tablas.
const MONTOS_PRESENCIAL = /489\.?147|652\.?034|137\.?272/;

describe('uade_tuition sin argumentos, cursando una carrera online', () => {
  it.each([['pegado a su fila', PDF_PEGADO], ['suelto más adelante', PDF_SUELTO], ['sin fila online en el PDF', PDF_SIN_FILA_ONLINE]])('no da ningún monto de la presencial (valor online %s)', async (_caso, pdf) => {
    const { texto, r } = await tuition(pdf, [ONLINE]);
    expect(r.consulta).toContain('(ONLINE)');
    expect(r.carreras ?? []).toEqual([]);
    const { notas: _n, ...sinNotas } = r;
    expect(JSON.stringify(sinNotas)).not.toMatch(MONTOS_PRESENCIAL);
    expect(texto).not.toMatch(MONTOS_PRESENCIAL);
  });

  it('dice que no tiene el arancel online, cuál es la fila y dónde verlo', async () => {
    const { r } = await tuition(PDF_PEGADO, [ONLINE]);
    expect(r.arancelOnline).toMatch(/no tengo el arancel/i);
    expect(r.arancelOnline).toContain('V131 Lic. en Gestión de la Tecnología Ficticia (ONLINE)');
    expect(r.arancelOnline).toMatch(/webcampus_section.*aranceles_pdf/);
  });

  it('también cuando la carrera no dice ONLINE pero el plan lleva V', async () => {
    const { r } = await tuition(PDF_PEGADO, [{ ...PRESENCIAL, plan: 'V13121' }]);
    expect(r.carreras ?? []).toEqual([]);
    expect(r.arancelOnline).toMatch(/no tengo el arancel/i);
  });

  it('no le pone a la fila online un monto que no es el suyo', () => {
    for (const pdf of [PDF_PEGADO, PDF_SUELTO]) {
      const a = parseAranceles(pdf);
      expect(a.online).toEqual([{ codigo: 'V131', carrera: 'Lic. en Gestión de la Tecnología Ficticia (ONLINE)' }]);
      expect(a.carreras.map((c) => c.codigo)).not.toContain('V131');
    }
  });
});

describe('uade_tuition sin argumentos, cursando una carrera presencial', () => {
  it('da los montos de su carrera y avisa que la versión online tiene otro arancel', async () => {
    const { r } = await tuition(PDF_PEGADO, [PRESENCIAL]);
    expect(r.carreras).toEqual([expect.objectContaining({ codigo: '131', matriculaCuatrimestral: { manana: 489147, tarde: 489147, noche: 489147 } })]);
    expect(r.arancelOnline).toMatch(/presencial/);
  });

  it('una carrera sin versión online sale como hoy, sin aviso', async () => {
    const { r } = await tuition(PDF_PEGADO, [{ carrera: 'INGENIERÍA FICTICIA', plan: '1621', estado: 'Activa' }]);
    expect(r.carreras.map((c: { codigo: string }) => c.codigo)).toEqual(['16']);
    expect(r.arancelOnline).toBeUndefined();
  });
});

describe('uade_tuition por nombre, en una carrera con las dos versiones', () => {
  it('da la presencial y dice que la online es otra, con su código', async () => {
    const { r } = await tuition(PDF_PEGADO, [], { degree: 'gestión de la tecnología' });
    expect(r.carreras.map((c: { codigo: string }) => c.codigo)).toEqual(['131']);
    expect(r.arancelOnline).toMatch(/presencial/);
    expect(r.arancelOnline).toContain('V131');
    expect(r.arancelOnline).toMatch(/webcampus_section.*aranceles_pdf/);
  });

  it('una carrera online de nombre parecido no se presenta como su versión online', async () => {
    const pdf = PDF_PEGADO.replace(FILA_ONLINE, 'V132 Lic. en Gestión de la Tecnología Ficticia Aplicada (ONLINE)');
    const { r } = await tuition(pdf, [], { degree: 'gestión de la tecnología' });
    expect(r.carreras.map((c: { codigo: string }) => c.codigo)).toEqual(['131']);
    expect(r.arancelOnline).toBeUndefined();
  });

  it('cursando online, con dos filas online parecidas las nombra a las dos y no elige', async () => {
    const pdf = PDF_PEGADO.replace(FILA_ONLINE, `${FILA_ONLINE} Virtual 390.993 V132 Lic. en Gestión de la Tecnología Ficticia Aplicada (ONLINE)`);
    const { r } = await tuition(pdf, [ONLINE]);
    expect(r.arancelOnline).toContain('V131 Lic. en Gestión de la Tecnología Ficticia (ONLINE); V132 Lic. en Gestión de la Tecnología Ficticia Aplicada (ONLINE)');
  });

  it('si se pide la online por nombre, no da los montos de la presencial', async () => {
    const { r } = await tuition(PDF_PEGADO, [], { degree: 'gestión de la tecnología online' });
    expect(r.carreras ?? []).toEqual([]);
    expect(r.arancelOnline).toMatch(/no tengo el arancel/i);
  });
});
