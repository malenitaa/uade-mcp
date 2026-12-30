// #168: una ventana de inscripción no figura abierta cuando ya cerró ni cerrada cuando ya abrió, y
// lo que se arma con una copia que no se pudo actualizar lo dice, con la fecha.
import { afterEach, describe, expect, it, vi } from 'vitest';

// Carpeta de datos temporal, llavero en memoria y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-ventanas-'));
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { llavero: new Map<string, string>(), tz: process.env.TZ };
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { return amb.llavero.get(this.k) ?? null; }
    setPassword(v: string) { amb.llavero.set(this.k, v); }
    deletePassword() { return amb.llavero.delete(this.k); }
  },
}));

type R = { content: { type: string; text: string }[]; isError?: boolean };
function servidorFalso() {
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } };
  return { server: server as never, tools };
}
const PERMISOS = new Set(['pia.leer']) as never;
// La copia local toma Date.now al crearse: cada test arranca con los módulos de cero y su propia copia.
afterEach(() => {
  vi.resetModules(); vi.useRealTimers(); amb.llavero.clear();
  if (amb.tz === undefined) delete process.env.TZ; else process.env.TZ = amb.tz;
});
const ahora = (iso: string) => vi.setSystemTime(new Date(iso));
const empezar = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); ahora(iso); };
const texto = (r: R) => r.content[0]!.text;

// Una ventana que abre el 10/02/2027 a las 12:00 y cierra el 12/02 a las 18:00 (hora de Argentina):
// el sitio la muestra abierta o cerrada según la hora en que se lo consulta.
const ABRE = Date.parse('2027-02-10T12:00:00-03:00'), CIERRA = Date.parse('2027-02-12T18:00:00-03:00');
async function sitioEnHora() {
  const estado = { pedidos: 0 };
  const insc = { ventanas: async () => { estado.pedidos++; return [{ sede: null, nombre: 'Asignaturas 1er Cuatrimestre 2027', tipo: 'inscripcion', abierta: Date.now() >= ABRE && Date.now() < CIERRA, desde: '2027-02-10T12:00', hasta: '2027-02-12T18:00' }]; } };
  const { server, tools } = servidorFalso();
  (await import('../src/tools/inscripciones.js')).registerInscripcionesTools(server, PERMISOS, {} as never, insc as never);
  const abierta = async (cuando: string) => { ahora(cuando); return JSON.parse(texto(await tools.uade_enrollment_windows!({}))).ventanas[0].abierta as boolean; };
  return { estado, abierta };
}

describe('con la copia vigente', () => {
  it('preguntó 11:50, abrió 12:00: a las 12:05 figura abierta', async () => {
    empezar('2027-02-10T11:00:00-03:00');
    const { abierta } = await sitioEnHora();
    expect(await abierta('2027-02-10T11:50:00-03:00')).toBe(false);
    expect(await abierta('2027-02-10T12:05:00-03:00')).toBe(true);
  });

  it('preguntó 17:30, cerró 18:00: a las 18:30 figura cerrada', async () => {
    empezar('2027-02-12T17:00:00-03:00');
    const { abierta } = await sitioEnHora();
    expect(await abierta('2027-02-12T17:30:00-03:00')).toBe(true);
    expect(await abierta('2027-02-12T18:30:00-03:00')).toBe(false);
  });

  it.each(['Asia/Tokyo', 'UTC', 'America/Los_Angeles'])('da lo mismo con la compu en %s', async (tz) => {
    process.env.TZ = tz;
    empezar('2027-02-10T11:00:00-03:00');
    const { estado, abierta } = await sitioEnHora();
    expect(await abierta('2027-02-10T11:50:00-03:00')).toBe(false);
    expect(await abierta('2027-02-10T11:59:00-03:00')).toBe(false);
    expect(estado.pedidos).toBe(1); // todavía no abrió: no se vuelve a pedir
    expect(await abierta('2027-02-10T12:05:00-03:00')).toBe(true);
    expect(estado.pedidos).toBe(2);
  });

  it('si no se cruzó ninguna fecha, la segunda consulta sale de la copia', async () => {
    empezar('2027-02-10T13:00:00-03:00');
    const { estado, abierta } = await sitioEnHora();
    expect(await abierta('2027-02-10T13:00:00-03:00')).toBe(true);
    expect(await abierta('2027-02-10T15:30:00-03:00')).toBe(true);
    expect(estado.pedidos).toBe(1);
  });

  it('sin cruzar fechas, a las 3 horas se vuelve a pedir como siempre', async () => {
    empezar('2027-02-10T13:00:00-03:00');
    const { estado, abierta } = await sitioEnHora();
    await abierta('2027-02-10T13:00:00-03:00');
    await abierta('2027-02-10T16:01:00-03:00');
    expect(estado.pedidos).toBe(2);
  });
});

// #190: a la hora justa, el sitio puede tardar en ponerse al día o el reloj de la compu estar adelantado.
describe('cuando el sitio contradice a las fechas', () => {
  const CERRADA_TODAVIA = /"Asignaturas 1er Cuatrimestre 2027" figura cerrada.*10\/02\/2027 12:00.*ya debería estar abierta/;
  const ABIERTA_TODAVIA = /"Asignaturas 1er Cuatrimestre 2027" figura abierta.*ya debería estar cerrada/;
  async function sitio(abierta: boolean, fechas: Record<string, string | null> = {}) {
    const estado = { pedidos: 0, abierta };
    const insc = { ventanas: async () => { estado.pedidos++; return [{ sede: null, nombre: 'Asignaturas 1er Cuatrimestre 2027', tipo: 'inscripcion', abierta: estado.abierta, desde: '2027-02-10T12:00', hasta: '2027-02-12T18:00', ...fechas }]; } };
    const { server, tools } = servidorFalso();
    (await import('../src/tools/inscripciones.js')).registerInscripcionesTools(server, PERMISOS, {} as never, insc as never);
    const consultar = async (cuando: string) => { ahora(cuando); const r = JSON.parse(texto(await tools.uade_enrollment_windows!({}))); return { abierta: r.ventanas[0].abierta as boolean, aviso: r.aviso as string | undefined }; };
    return { estado, consultar };
  }

  it('abrió hace segundos y el sitio dice cerrada: lo avisa, y al minuto vuelve a pedir', async () => {
    empezar('2027-02-10T12:00:05-03:00');
    const { estado, consultar } = await sitio(false);
    const r = await consultar('2027-02-10T12:00:05-03:00');
    expect(r.abierta).toBe(false);
    expect(r.aviso).toMatch(CERRADA_TODAVIA);
    await consultar('2027-02-10T12:00:50-03:00');
    expect(estado.pedidos).toBe(1); // dentro del minuto sale de la copia
    estado.abierta = true;
    expect(await consultar('2027-02-10T12:01:10-03:00')).toEqual({ abierta: true, aviso: undefined });
    await consultar('2027-02-10T14:00:00-03:00');
    expect(estado.pedidos).toBe(2); // ya coincide: vale el plazo de siempre
  });

  it('cerró hace segundos y el sitio dice abierta: lo mismo', async () => {
    empezar('2027-02-12T18:00:05-03:00');
    const { estado, consultar } = await sitio(true);
    expect((await consultar('2027-02-12T18:00:05-03:00')).aviso).toMatch(ABIERTA_TODAVIA);
    estado.abierta = false;
    expect(await consultar('2027-02-12T18:01:10-03:00')).toEqual({ abierta: false, aviso: undefined });
  });

  it('el sitio la muestra abierta antes de hora: también', async () => {
    empezar('2027-02-10T11:00:00-03:00');
    const { estado, consultar } = await sitio(true);
    expect((await consultar('2027-02-10T11:00:00-03:00')).aviso).toMatch(/todavía no debería estar abierta/);
    await consultar('2027-02-10T11:01:10-03:00');
    expect(estado.pedidos).toBe(2);
  });

  it('una que se contradice no hace esperar a otra que abre antes de que pase el minuto: se relee y viene con su link', async () => {
    empezar('2027-02-10T11:59:40-03:00');
    const estado = { pedidos: 0 };
    const base = { sede: null, tipo: 'inscripcion', hasta: '2027-02-12T18:00' };
    const insc = { ventanas: async () => {
      estado.pedidos++;
      const abrio = Date.now() >= ABRE;
      return [{ ...base, nombre: 'Atrasada', abierta: false, desde: '2027-02-01T12:00' }, { ...base, nombre: 'Verano', abierta: abrio, desde: '2027-02-10T12:00', ...(abrio && { link: 'https://inscripcionespia.uade.edu.ar/x?param=F' }) }];
    } };
    const { leerVentanas } = await import('../src/tools/ventanas.js');
    await leerVentanas(insc as never);
    ahora('2027-02-10T12:00:05-03:00');
    const verano = (await leerVentanas(insc as never)).ventanas[1]!;
    expect([estado.pedidos, verano.abierta, Boolean(verano.link)]).toEqual([2, true, true]);
  });

  it.each([['sin fecha de cierre', { hasta: null }], ['sin fecha de apertura', { desde: null }], ['sin ninguna', { desde: null, hasta: null }]])('%s no se sabe si contradice: no avisa y vale el plazo de siempre', async (_n, fechas) => {
    empezar('2027-02-10T13:00:00-03:00');
    const { estado, consultar } = await sitio(false, fechas);
    expect((await consultar('2027-02-10T13:00:00-03:00')).aviso).toBeUndefined();
    await consultar('2027-02-10T13:05:00-03:00');
    expect(estado.pedidos).toBe(1);
  });
});

// Leído el 01/03/2030 a las 07:00 de Argentina; después la sesión vence y las ventanas no se pueden releer.
const VENTANA = { sede: null, nombre: 'Inscripción 1er cuatrimestre', tipo: 'inscripcion', abierta: true, desde: '2030-02-25', hasta: '2030-03-05T18:00', link: 'https://inscripcionespia.uade.edu.ar/x?param=F' };
const CLASE = { clase: '3376', codigo: '9.9.102', materia: 'MATERIA', sede: 'CENTRO', turno: 'NOCHE', dias: ['L'], horario: '18:30', desde: '2030-03-10', hasta: '2030-07-10' };
async function conSesionQueVence(ventana: Record<string, unknown> = VENTANA) {
  empezar('2030-03-01T10:00:00Z');
  const estado = { vencida: false };
  const { SessionExpiredError } = await import('../src/net/session.js');
  const insc = {
    ventanas: async () => { if (estado.vencida) throw new SessionExpiredError('Inscripciones'); return [ventana]; },
    linkProgramacion: async () => '/x',
    cronograma: async () => ({ url: 'https://inscripciones.uade.edu.ar/c.jpg', alt: 'Cronograma', mimeType: 'image/jpeg', bytes: new Uint8Array([1]) }),
  };
  const wc = { oferta: async () => [CLASE], historial: async () => ({ carrera: 'X', materias: [] }), cursada: async () => ({ aulas: [] }) };
  const pia = { buscar: async () => ({ clases: [], materias: [] }) };
  const { server, tools } = servidorFalso();
  (await import('../src/tools/pia.js')).registerPiaTools(server, PERMISOS, wc as never, insc as never, pia as never);
  (await import('../src/tools/inscripciones.js')).registerInscripcionesTools(server, PERMISOS, wc as never, insc as never);
  const vencer = (iso: string) => { estado.vencida = true; ahora(iso); };
  return { tools, vencer };
}
const RESUMEN = { kind: 'class', subject: '9.9.102', classNumber: '3376' };
const COPIA = /copia guardada el 01\/03\/2030 07:00 \(no se pudo actualizar: sesión vencida\)/;

describe('con una copia que no se pudo actualizar', () => {
  it('pia_prepare_enrollment no afirma que una ventana que cerró hace 16 días está abierta, y dice de cuándo es la copia', async () => {
    const { tools, vencer } = await conSesionQueVence();
    expect(texto(await tools.pia_prepare_enrollment!(RESUMEN))).toContain('Ventanas abiertas: Inscripción 1er cuatrimestre');
    vencer('2030-03-21T10:00:00Z'); // cerró el 05/03 a las 18:00
    const r = await tools.pia_prepare_enrollment!(RESUMEN);
    expect(r.isError).toBe(true);
    expect(texto(r)).toContain('No hay ninguna ventana de inscripción a materias abierta ahora.');
    expect(texto(r)).toMatch(COPIA);
  });

  it('pia_prepare_enrollment, con la ventana todavía abierta, da el resumen y dice de cuándo es la copia', async () => {
    const { tools, vencer } = await conSesionQueVence();
    await tools.pia_prepare_enrollment!(RESUMEN);
    vencer('2030-03-03T10:00:00Z');
    const r = await tools.pia_prepare_enrollment!(RESUMEN);
    expect(r.isError).toBeUndefined();
    expect(texto(r)).toContain('Ventanas abiertas: Inscripción 1er cuatrimestre');
    expect(texto(r)).toMatch(COPIA);
  });

  it('uade_enrollment_windows: la ventana figura cerrada y la respuesta dice de cuándo es la copia', async () => {
    const { tools, vencer } = await conSesionQueVence();
    await tools.uade_enrollment_windows!({});
    vencer('2030-03-21T10:00:00Z');
    const r = JSON.parse(texto(await tools.uade_enrollment_windows!({})));
    expect(r.ventanas[0].abierta).toBe(false);
    expect(r.aviso).toMatch(COPIA);
  });

  it('una ventana que abrió después de la lectura figura abierta', async () => {
    const { tools, vencer } = await conSesionQueVence({ ...VENTANA, abierta: false, desde: '2030-03-02T12:00', link: undefined });
    expect(JSON.parse(texto(await tools.uade_enrollment_windows!({}))).ventanas[0].abierta).toBe(false);
    vencer('2030-03-03T10:00:00Z');
    expect(JSON.parse(texto(await tools.uade_enrollment_windows!({}))).ventanas[0].abierta).toBe(true);
  });

  it('una ventana sin fechas legibles respeta lo que dice la página', async () => {
    const { tools, vencer } = await conSesionQueVence({ ...VENTANA, desde: null, hasta: null });
    await tools.uade_enrollment_windows!({});
    vencer('2030-03-21T10:00:00Z');
    const r = JSON.parse(texto(await tools.uade_enrollment_windows!({})));
    expect(r.ventanas[0].abierta).toBe(true);
    expect(r.aviso).toMatch(COPIA);
  });

  it('uade_enrollment_schedule dice de cuándo son las ventanas y no las da por abiertas', async () => {
    const { tools, vencer } = await conSesionQueVence();
    await tools.uade_enrollment_schedule!({ file: false });
    vencer('2030-03-21T10:00:00Z');
    const r = JSON.parse(texto(await tools.uade_enrollment_schedule!({ file: false })));
    expect(r.ventanasDeInscripcion[0].abierta).toBe(false);
    expect(r.avisoDeVentanas).toMatch(COPIA);
  });

  it('uade_enrollment_schedule dice de cuándo son las aprobadas y el turno si no se pudieron releer después de refrescar', async () => {
    empezar('2030-03-01T10:00:00Z');
    let caida = false;
    const wc = {
      historial: async () => { if (caida) throw new Error('WebCampus respondió 503'); return { carrera: 'LIC. DE PRUEBA', plan: '1', promedio: null, materias: [{ codigo: '9.9.001', situacion: 'aprobada' }] }; },
      cursada: async () => { if (caida) throw new Error('WebCampus respondió 503'); return { aulas: [{ seccion: 'Cursada regular', horario: 'Lunes 18:30 - 22:30' }] }; },
    };
    const insc = { cronograma: async () => ({ url: 'https://inscripciones.uade.edu.ar/c.png', alt: 'Cronograma ficticio', mimeType: 'image/png', bytes: new Uint8Array([1]) }), ventanas: async () => [] };
    const { server, tools } = servidorFalso();
    (await import('../src/tools/inscripciones.js')).registerInscripcionesTools(server, PERMISOS, wc as never, insc as never);
    const { cache } = await import('../src/cache/cache.js');
    const pedir = async () => JSON.parse(texto(await tools.uade_enrollment_schedule!({ file: false })));

    expect((await pedir()).avisoDeCopia).toBeUndefined(); // recién leído: nada que avisar
    cache.clear();
    caida = true;
    ahora('2030-03-02T10:00:00Z');
    const r = await pedir();
    expect(r.actualizado).toBe('2030-03-02T10:00:00.000Z'); // el cronograma sí se releyó
    expect(r.aprobadas.total).toBe(1);
    expect(r.turnoActualInferido).toMatch(/^noche/);
    expect(r.avisoDeCopia).toMatch(/aprobadas.*copia guardada el 01\/03\/2030 07:00.*UADE no respondió/);
    expect(r.avisoDeCopia).toMatch(/turno.*copia guardada el 01\/03\/2030 07:00.*UADE no respondió/);
  });

  it('pia_class_search dice de cuándo son las ventanas', async () => {
    const { tools, vencer } = await conSesionQueVence();
    const args = { subjects: ['9.9.102'] };
    expect(JSON.parse(texto(await tools.pia_class_search!(args))).avisoDeCopia).toBeUndefined();
    vencer('2030-03-03T10:00:00Z');
    const conCopia = JSON.parse(texto(await tools.pia_class_search!(args)));
    expect(conCopia.avisoDeCopia).toMatch(COPIA);
    expect(conCopia.aviso).not.toMatch(COPIA); // la marca de texto ajeno va aparte (#141)
    vencer('2030-03-21T10:00:00Z');
    const r = await tools.pia_class_search!(args);
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(COPIA);
  });
});

// #154: después de refrescar, lo que no se pudo releer sale de la copia. Lo que se arma con eso lo dice.
describe('después de refrescar con WebCampus caído', () => {
  async function armar() {
    empezar('2030-03-01T10:00:00Z');
    const caidas = new Set<string>();
    const leer = <T>(que: string, v: T) => async () => { if (caidas.has(que)) throw new Error('WebCampus respondió 503'); return v; };
    const wc = {
      historial: leer('historial', { carrera: 'LIC. DE PRUEBA', plan: '1', promedio: null, materias: [] }),
      correlativas: leer('correlativas', { plan: '1', materias: [{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA', anio: '1° Año', cuatrimestre: null, anteriores: [] }] }),
      ofertaMaterias: leer('materias', [{ codigo: '9.9.001', nombre: 'MATERIA FICTICIA' }]),
      oferta: leer('clases', [{ codigo: '9.9.001', materia: 'MATERIA FICTICIA', sede: 'SEDE FICTICIA', clase: '1234', turno: 'NOCHE', dias: ['L'], horario: '18:30 - 22:30', desde: '2030-03-18', hasta: '2030-07-05' }]),
    };
    const insc = { linkProgramacion: async () => '/x' };
    const { server, tools } = servidorFalso();
    const permisos = new Set(['webcampus.leer', 'pia.leer']) as never;
    const m = await import('../src/tools/inscripciones.js');
    m.registerElegibilidadTools(server, permisos, wc as never, insc as never);
    m.registerPlanCuatrimestreTools(server, permisos, wc as never, insc as never);
    (await import('../src/tools/planuade.js')).registerPlanUadeTools(server, permisos, wc as never, async () => {});
    const { cache } = await import('../src/cache/cache.js');
    return { tools, refrescarSin: (...que: string[]) => { cache.clear(); caidas.clear(); que.forEach((q) => caidas.add(q)); ahora('2030-03-02T10:00:00Z'); } };
  }
  const deCopia = (que: string) => new RegExp(`${que}[^.]* de una copia guardada el 01/03/2030 07:00 \\(no se pudo actualizar: UADE no respondió\\)`);

  it('uade_plan_next_term con materias dice qué salió de la copia, y solo eso', async () => {
    const { tools, refrescarSin } = await armar();
    const pedir = async () => JSON.parse(texto(await tools.uade_plan_next_term!({ subjects: ['9.9.001'], view: false, file: false })));
    expect((await pedir()).avisoDeCopia).toBeUndefined();
    refrescarSin('correlativas', 'clases');
    const r = await pedir();
    expect(r.combinaciones).toHaveLength(1);
    expect(r.avisoDeCopia).toMatch(deCopia('correlativas'));
    expect(r.avisoDeCopia).toMatch(deCopia('programación de clases'));
    expect(r.avisoDeCopia).not.toContain('historial');
  });

  it('uade_plan_next_term sin materias avisa por la lista de lo que se dicta', async () => {
    const { tools, refrescarSin } = await armar();
    const pedir = async () => JSON.parse(texto(await tools.uade_plan_next_term!({ view: false, file: false })));
    expect((await pedir()).avisoDeCopia).toBeUndefined();
    refrescarSin('materias');
    const r = await pedir();
    expect(r.podesCursarYSeDictan).toHaveLength(1);
    expect(r.avisoDeCopia).toMatch(deCopia('materias que se dictan'));
  });

  it('uade_eligible_subjects avisa por las correlativas y por lo que se dicta', async () => {
    const { tools, refrescarSin } = await armar();
    const pedir = async () => JSON.parse(texto(await tools.uade_eligible_subjects!({})));
    expect((await pedir()).avisoDeCopia).toBeUndefined();
    refrescarSin('correlativas', 'materias');
    const r = await pedir();
    expect(r.podesCursar[0].seDicta).toBe(true);
    expect(r.avisoDeCopia).toMatch(deCopia('correlativas'));
    expect(r.avisoDeCopia).toMatch(deCopia('materias que se dictan'));
  });

  it('planuade_import_transcript avisa que el historial es de la copia', async () => {
    const { tools, refrescarSin } = await armar();
    const pedir = async () => texto(await tools.planuade_import_transcript!({ open: false, faculty: 'fain' }));
    expect(await pedir()).not.toContain('copia guardada');
    refrescarSin('historial');
    const r = await pedir();
    expect(r).toContain('#importar=');
    expect(r).toMatch(deCopia('historial'));
  });
});
