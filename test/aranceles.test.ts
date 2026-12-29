// Tabla de aranceles: filas por código (tres tablas en orden), facultad, vigencia y búsqueda por carrera.
import { describe, expect, it, vi } from 'vitest';
import { buscarCarrera, coincidencia, montosFaltantes, parseAranceles } from '../src/sources/webcampus/aranceles.js';
import { registerSeccionesTools } from '../src/tools/secciones.js';

// La copia local, en memoria y a la vista: la clave importa (lo guardado antes traía montos corridos).
const copia = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../src/cache/cache.js', () => ({ TTL: {}, cache: { get: async (k: string, _t: number, fn: () => Promise<unknown>) => {
  if (!copia.has(k)) copia.set(k, await fn());
  return { value: copia.get(k), actualizado: '2030-01-01T00:00' };
} } }));

// Texto sintético con el desorden típico del PDF: títulos después de las filas, valores sueltos.
const texto = [
  'Cod. Facultad Cod.Carr. Facultad de Ingeniería y Ciencias Exactas - Carreras Mañana Tarde Noche',
  '16 Ingeniería Ficticia 489.147 489.147 489.147 131 Lic. en Gestión de la Tecnología Ficticia 489.147 489.147 489.147',
  'V131 Lic. en Gestión de la Tecnología Ficticia (ONLINE) Cod.Carr. Facultad de Comunicación - Carreras Mañana Tarde Noche',
  '73 Lic. en Comunicación Ficticia 512.344 512.344 512.344 Virtual 490.993 ARANCELES VIGENTES A PARTIR DEL 1/10/2030 CAMPUS BUENOS AIRES Valor Matrícula Cuatrimestral | en pesos',
  'Cod. Facultad Cod.Carr. Facultad de Ingeniería y Ciencias Exactas - Carreras Mañana Tarde Noche',
  '16 Ingeniería Ficticia 625.502 562.619 541.430 131 Lic. en Gestión de la Tecnología Ficticia 652.034 573.284 586.444 73 Lic. en Comunicación Ficticia 700.000 600.000 500.000 652.034 519.886',
  'Valor de referencia cuota mensual por 5 inscripciones a Asignatura de 68 hs | en pesos',
  'Cod. Facultad Cod.Carr. Facultad de Ingeniería y Ciencias Exactas - Carreras Mañana Tarde Noche',
  '16 Ingeniería Ficticia 133.791 106.316 103.996 131 Lic. en Gestión de la Tecnología Ficticia 137.272 120.692 123.463 73 Lic. en Comunicación Ficticia 150.000 120.000 100.000',
  'Valores Asignaturas Individuales (valor cuota mensual por asignatura)| en pesos',
  ...['---- 426.440 ----', '---- 568.617 ----', '---- 119.714 ----'].map((v) => `Cod. Facultad Cod.Carr. Campus UADE Costa Argentina - Carreras Mañana Tarde Noche P131 Lic. en Gestión de la Tecnología Ficticia ${v}`),
  'Los aranceles del Turno Virtual de carreras presenciales serán equivalentes a los aranceles de Turno Mañana de la misma carrera, a excepción de aquellas que tengan su versión ONLINE. En estos casos, el valor del Turno Virtual tendrá el mismo valor que el de la carrera online.',
  'Cod. Otros Aranceles - Derecho de Admisión 286.000 - Derecho de Admisión - Costa Argentina 209.000 - Gasto Administrativo para Extranjeros - Grado USD 300',
].join(' ');

describe('parseAranceles', () => {
  const a = parseAranceles(texto, 0);

  it('con pocas carreras legibles avisa que el PDF cambió de formato', () => {
    expect(() => parseAranceles(texto)).toThrow('cambió de formato');
  });

  it('una fila por carrera con los tres valores por turno, facultad y campus', () => {
    expect(a.carreras.map((c) => c.codigo)).toEqual(['16', '131', '73', 'P131']);
    expect(a.carreras[1]).toEqual({
      codigo: '131', carrera: 'Lic. en Gestión de la Tecnología Ficticia', facultad: 'Facultad de Ingeniería y Ciencias Exactas', campus: 'Buenos Aires',
      matriculaCuatrimestral: { manana: 489147, tarde: 489147, noche: 489147 },
      cuotaMensual5Materias: { manana: 652034, tarde: 573284, noche: 586444 },
      cuotaMensualPorMateria: { manana: 137272, tarde: 120692, noche: 123463 },
    });
    expect(a.carreras[3]).toMatchObject({ campus: 'Costa Argentina', cuotaMensual5Materias: { manana: null, tarde: 568617, noche: null } });
    // Los valores sueltos después de una fila no inventan filas ni cambian la siguiente.
    expect(a.carreras[2]!.cuotaMensual5Materias).toEqual({ manana: 700000, tarde: 600000, noche: 500000 });
  });

  it('vigencia, derecho de admisión y notas', () => {
    expect(a.vigenciaDesde).toBe('2030-10-01');
    expect(a.derechoAdmision).toBe(286000);
    expect(a.derechoAdmisionCosta).toBe(209000);
    expect(a.notas[0]).toMatch(/^Los aranceles del Turno Virtual/);
  });

  it('busca por nombre, también con el nombre abreviado de WebCampus; Costa solo si se pide', () => {
    expect(coincidencia('LIC. EN GESTIÓN DE TEC. DE LA INF. (PLAN 13121)', 'Lic. en Gestión de la Tecnología de la Información')).toBe(1);
    expect(buscarCarrera(a, 'gestion de tecnologia').map((c) => c.codigo)).toEqual(['131']);
    expect(buscarCarrera(a, 'gestion de tecnologia costa').map((c) => c.codigo)).toEqual(['131', 'P131']);
    expect(buscarCarrera(a, 'ingeniería').map((c) => c.codigo)).toEqual(['16']);
    expect(buscarCarrera(a, 'abogacía')).toEqual([]);
  });
});

// Un PDF como el vigente: tres tablas por campus, cada una con su encabezado. Montos y carreras inventados.
const COMPLETA = '16 Ingeniería Ficticia';
const pdf = (tablas: [string, string, string], costa?: [string, string, string]) => [
  ...tablas.map((filas) => `Cod. Facultad Cod.Carr. Facultad de Ingeniería - Carreras Mañana Tarde Noche ${filas}`),
  ...(costa ?? []).map((filas) => `Cod. Facultad Cod.Carr. Campus UADE Costa Argentina - Carreras Mañana Tarde Noche ${filas}`),
].join(' ');
const M = { matriculaCuatrimestral: '480.000 480.000 480.000', cuotaMensual5Materias: '700.000 600.000 500.000', cuotaMensualPorMateria: '150.000 120.000 100.000' };
const CAMPOS = Object.keys(M) as (keyof typeof M)[];
const LEIDO = {
  matriculaCuatrimestral: { manana: 480000, tarde: 480000, noche: 480000 },
  cuotaMensual5Materias: { manana: 700000, tarde: 600000, noche: 500000 },
  cuotaMensualPorMateria: { manana: 150000, tarde: 120000, noche: 100000 },
};
// La 73 no tiene fila en la tabla `falta`, y es la primera de las otras dos: no hay otra fila que ayude a ubicarla.
const sinFila = (falta: keyof typeof M) => pdf(CAMPOS.map((c) => `${c === falta ? '' : `73 Lic. en Comunicación Ficticia ${M[c]} `}${COMPLETA} ${M[c]}`) as [string, string, string]);

describe('cada monto sale de su tabla (#99)', () => {
  it.each(CAMPOS)('si a una carrera le falta la fila de %s, ese campo queda vacío y los otros dos no se corren', (falta) => {
    const c = parseAranceles(sinFila(falta), 0).carreras.find((x) => x.codigo === '73');
    expect(c).toMatchObject({ ...LEIDO, [falta]: null });
  });

  it('una nota con un número y montos sueltos ("mínimo es de 6 Asignaturas. 642.933…") no es una fila de la carrera 6', () => {
    const f = (m: string) => `6 Lic. en Producción Ficticia ${m} ${COMPLETA} ${m}`;
    const nota = '(*) Para estas carreras el mínimo es de 6 Asignaturas. 642.933 507.776 699.174';
    const a = parseAranceles(pdf([f(M.matriculaCuatrimestral), f(M.cuotaMensual5Materias), `${nota} ${f(M.cuotaMensualPorMateria)}`]), 0);
    expect(a.carreras.find((x) => x.codigo === '6')).toMatchObject({ carrera: 'Lic. en Producción Ficticia', ...LEIDO });
  });

  it.each([false, true])('el plan nuevo de una carrera va aparte, con sus montos (primero en la tabla: %s)', (primero) => {
    const NUEVO = '33 Lic. en Gastronomía Ficticia (Plan Nuevo - Ficticio) 999.999 999.999 999.999';
    const f = (m: string) => `33 Lic. en Gastronomía Ficticia ${m}`;
    const a = parseAranceles(pdf([f(M.matriculaCuatrimestral), (primero ? [NUEVO, f(M.cuotaMensual5Materias)] : [f(M.cuotaMensual5Materias), NUEVO]).join(' '), f(M.cuotaMensualPorMateria)]), 0);
    expect(a.carreras).toHaveLength(2);
    expect(a.carreras.find((c) => !c.carrera.includes('Plan Nuevo'))).toMatchObject(LEIDO);
    const nuevo = a.carreras.find((c) => c.carrera.includes('Plan Nuevo'))!;
    expect(nuevo).toMatchObject({ codigo: '33', matriculaCuatrimestral: null, cuotaMensual5Materias: { manana: 999999 }, cuotaMensualPorMateria: null });
    expect(buscarCarrera(a, 'gastronomía ficticia')).toHaveLength(2);
  });

  it('una fila online (código con V) seguida de tres valores no se lee como presencial', () => {
    const a = parseAranceles(pdf([`V999 Lic. en Exclusiva Ficticia (ONLINE) Virtual 390.993 652.034 519.886 ${COMPLETA} ${M.matriculaCuatrimestral}`, `${COMPLETA} ${M.cuotaMensual5Materias}`, `${COMPLETA} ${M.cuotaMensualPorMateria}`]), 0);
    expect(a.carreras.map((c) => c.codigo)).toEqual(['16']);
  });

  it('lee los códigos de cinco cifras', () => {
    const f = (m: string) => `22183 Prog. Conj. Ficticio ${m}`;
    expect(parseAranceles(pdf([f(M.matriculaCuatrimestral), f(M.cuotaMensual5Materias), f(M.cuotaMensualPorMateria)]), 0).carreras[0]).toMatchObject({ codigo: '22183', ...LEIDO });
  });

  it('el campus sale de la tabla: en las de Costa hay carreras sin la P', () => {
    const f = (m: string) => `${COMPLETA} ${m}`;
    const g = (m: string) => `741 Lic. en Gestión Ficticia (Costa Argentina) ${m}`;
    const a = parseAranceles(pdf(CAMPOS.map((c) => f(M[c])) as [string, string, string], CAMPOS.map((c) => g(M[c])) as [string, string, string]), 0);
    expect(a.carreras.map((c) => [c.codigo, c.campus])).toEqual([['16', 'Buenos Aires'], ['741', 'Costa Argentina']]);
    expect(a.carreras[1]).toMatchObject(LEIDO);
  });

  it('si no están las tres tablas de un campus no se sabe cuál es cuál: avisa que cambió el formato y no da montos', () => {
    const dos = pdf([`${COMPLETA} ${M.matriculaCuatrimestral}`, `${COMPLETA} ${M.cuotaMensual5Materias}`, '']).replace(/Cod\. Facultad(?!.*Cod\. Facultad)/, '');
    expect(() => parseAranceles(dos, 0)).toThrow('cambió de formato');
  });

  it.each(['P131 Lic. en Gestión Ficticia', '741 Lic. en Gestión Ficticia (Costa Argentina)'])('si cambia solo el encabezado de Costa, avisa y no pierde esas carreras en silencio (%s)', (carrera) => {
    const filas = (c: string) => CAMPOS.map((k) => `${c} ${M[k]}`) as [string, string, string];
    const t = pdf(filas(COMPLETA), filas(carrera)).replaceAll('Cod.Carr. Campus', 'Cod. Carr. Campus');
    expect(() => parseAranceles(t, 0)).toThrow('cambió de formato');
  });

  it('si cambia solo el encabezado de Buenos Aires, tampoco responde con Costa sola', () => {
    const filas = CAMPOS.map((k) => `${COMPLETA} ${M[k]}`) as [string, string, string];
    const costa = CAMPOS.map((k) => `P131 Lic. en Gestión Ficticia ${M[k]}`) as [string, string, string];
    const t = pdf(filas, costa).replaceAll('Cod.Carr. Facultad', 'Cod. Carr. Facultad');
    expect(() => parseAranceles(t, 0)).toThrow('cambió de formato');
  });

  it('pedir una carrera con "costa" la encuentra aunque el nombre no diga la sede', () => {
    const filas = (c: string) => CAMPOS.map((k) => `${c} ${M[k]}`) as [string, string, string];
    const a = parseAranceles(pdf(filas('33 Lic. en Gastronomía'), filas('P33 Lic. en Gastronomía Internacional')), 0);
    expect(buscarCarrera(a, 'gastronomía costa').map((c) => c.codigo)).toEqual(['P33']);
    expect(buscarCarrera(a, 'gastronomía').map((c) => c.codigo)).toEqual(['33']);
  });

  it('el mismo código en los dos campus son dos carreras: al que le falta un monto no se le pone el del otro', () => {
    const f = (m: string) => `741 Lic. en Gestión Ficticia ${m}`;
    const a = parseAranceles(pdf([f(M.matriculaCuatrimestral), COMPLETA, f(M.cuotaMensualPorMateria)], [f(M.matriculaCuatrimestral), f(M.cuotaMensual5Materias), f(M.cuotaMensualPorMateria)]), 0);
    expect(a.carreras.filter((c) => c.codigo === '741').map((c) => [c.campus, c.cuotaMensual5Materias])).toEqual([['Buenos Aires', null], ['Costa Argentina', LEIDO.cuotaMensual5Materias]]);
  });

  it('una carrera que está en una sola tabla sale con ese monto', () => {
    const a = parseAranceles(pdf([`73 Lic. en Comunicación Ficticia ${M.matriculaCuatrimestral}`, `${COMPLETA} ${M.cuotaMensual5Materias}`, `${COMPLETA} ${M.cuotaMensualPorMateria}`]), 0);
    expect(a.carreras.find((c) => c.codigo === '73')).toMatchObject({ matriculaCuatrimestral: LEIDO.matriculaCuatrimestral, cuotaMensual5Materias: null });
  });

  it('una fila con guiones en los tres turnos cuenta como monto que falta; con uno solo, no', () => {
    const con = (m: string) => montosFaltantes(parseAranceles(pdf([`${COMPLETA} ${M.matriculaCuatrimestral}`, `${COMPLETA} ${m}`, `${COMPLETA} ${M.cuotaMensualPorMateria}`]), 0).carreras[0]!);
    expect(con('---- ---- ----')).toEqual(['cuota mensual por 5 materias']);
    expect(con('---- 600.000 ----')).toEqual([]);
  });
});

describe('uade_tuition con una fila que falta', () => {
  async function responde(texto: string, degree: string) {
    let h!: (a: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;
    const fake = { registerTool: (n: string, _c: unknown, cb: typeof h) => { if (n === 'uade_tuition') h = cb; } };
    registerSeccionesTools(fake as never, new Set(['webcampus.leer']) as never, { textoCompleto: async () => ({ fuente: 'x', texto }) } as never);
    return (await h({ degree })).content[0]!.text;
  }
  const tuition = async (texto: string, degree: string) => JSON.parse(await responde(texto, degree));
  // El mínimo de carreras que exige el parser, para que la tool no lo tome por un cambio de formato.
  const letra = (i: number) => String.fromCharCode(97 + (i % 26)).repeat(3) + String.fromCharCode(97 + Math.floor(i / 26)).repeat(3);
  const relleno = (m: string) => Array.from({ length: 40 }, (_, i) => `${200 + i} Lic. en Relleno ${letra(i)} ${m}`).join(' ');
  const texto = pdf(CAMPOS.map((c) => `${c === 'cuotaMensual5Materias' ? '' : `73 Lic. en Comunicación Ficticia ${M[c]} `}${COMPLETA} ${M[c]} ${relleno(M[c])}`) as [string, string, string]);

  it('dice qué monto no está, de qué carrera, y manda al PDF', async () => {
    copia.clear();
    const r = await tuition(texto, 'comunicación ficticia');
    expect(r.carreras[0]).not.toHaveProperty('cuotaMensual5Materias');
    expect(r.montosQueFaltan).toMatch(/73 Lic\. en Comunicación Ficticia: cuota mensual por 5 materias/);
    expect(r.montosQueFaltan).toMatch(/webcampus_section.*aranceles_pdf/);
  });
  it('si la carrera está solo en Costa, lo dice y explica cómo pedirla', async () => {
    copia.clear();
    const costa = CAMPOS.map((c) => `741 Lic. en Gastronomía Ficticia ${M[c]}`) as [string, string, string];
    const t = `${texto} ${pdf(['', '', ''], costa).slice(pdf(['', '', '']).length + 1)}`;
    expect(await responde(t, 'gastronomía ficticia')).toMatch(/Costa Argentina.*741 Lic\. en Gastronomía Ficticia.*"costa"/);
    copia.clear();
    expect((await tuition(t, 'gastronomía ficticia costa')).carreras[0]).toMatchObject({ codigo: '741', campus: 'Costa Argentina' });
  });
  it('una carrera completa sale sin ese aviso', async () => {
    copia.clear();
    expect(await tuition(texto, 'ingeniería ficticia')).not.toHaveProperty('montosQueFaltan');
  });
  it('lo que guardó la versión anterior, con montos corridos, no se usa', async () => {
    copia.clear();
    const vieja = { codigo: '16', carrera: 'Ingeniería Ficticia', facultad: null, campus: 'Buenos Aires', matriculaCuatrimestral: { manana: 1, tarde: 1, noche: 1 }, cuotaMensual5Materias: null, cuotaMensualPorMateria: null };
    copia.set('aranceles:tabla:v2', { fuente: 'x', carreras: [vieja], online: [], notas: [] });
    expect((await tuition(texto, 'ingeniería ficticia')).carreras[0]).toMatchObject(LEIDO);
  });
});
