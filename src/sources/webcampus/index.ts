// "Nuestra API" de WebCampus: funciones de alto nivel que devuelven JSON tipado.
import { WebCampusClient, WEBCAMPUS } from './client.js';
import { parseCorrelativas, type Correlativas } from './correlativas.js';
import { parseEvento, parseEventos, parseHome, parseNovedad, type Evento, type EventoAgenda, type Home, type Novedad } from './novedades.js';
import { parseClasesDeConsulta, type ClasesDeConsulta } from './consultas.js';
import { buscarPorNombre, coincideNombre } from './nombres.js';
import { programa as leerPrograma, type Modalidad, type Programa } from './programas.js';
import { coincide, cronograma, parseActualizado, parseAdjuntosPrevios, parseLinksNovedades, parsePreviosXlsx, vigentes, type Cronograma, type ExamenPrevio } from './previos.js';
import { SessionExpiredError } from '../../net/session.js';
import {
  parsePlanificacion,
  type Planificacion,
  parseIntegrantes,
  parseOferta,
  type ClaseOfertada,
  type Docente,
  parseAsistencia,
  parseCuenta,
  parseCursada,
  parseHistorial,
  parsePeriodos,
  parsePlanes,
  type Asistencia,
  type Aula,
  type Cuenta,
  type Historial,
  type Periodo,
} from './parse.js';
import { conMotivo, ErrorDeUso } from '../../error-de-uso.js';

const ID = /^\d{1,12}$/;

type ExamenConCronograma = ExamenPrevio & { cronograma: string };

// Lo que hay publicado, sin nada de la persona.
export interface CronogramasPrevios {
  cronogramas: Cronograma[];
  avisos: string[]; // qué no se pudo leer, o qué versión no se pudo elegir
  incompleto: boolean; // algo falló al leer: conviene reintentar pronto
}

export interface ExamenesPrevios {
  cronogramas: Omit<Cronograma, 'examenes'>[];
  filtro: string;
  examenes: (ExamenConCronograma & { tuSituacion?: string })[];
  avisos?: string[];
}

// El período pedido no está en el menú: la lista guardada puede ser de ayer.
export class PeriodoInexistente extends ErrorDeUso {
  constructor(periodo: string) {
    super(`No existe el período ${periodo}`);
    conMotivo(this, 'ese período ya no está en el menú de WebCampus');
  }
}

export class WebCampus {
  constructor(private readonly client = new WebCampusClient()) {}

  async periodos(): Promise<Periodo[]> {
    return parsePeriodos((await this.client.get('/HomeWC.aspx')).html);
  }

  async cursada(periodo?: string): Promise<{ periodo: Periodo; aulas: Aula[] }> {
    const periodos = await this.periodos();
    const p = periodo ? periodos.find((x) => x.id === periodo) : periodos[0];
    if (!p) throw periodo ? new PeriodoInexistente(periodo) : new Error('No se encontraron períodos');
    return { periodo: p, aulas: parseCursada((await this.client.get(`/Home.aspx?Periodo=${p.id}`)).html) };
  }

  async asistencia(idAula: string): Promise<Asistencia> {
    if (!ID.test(idAula)) throw new Error('idAula inválido');
    return parseAsistencia((await this.client.get(`/AsistenciaAlumnos.aspx?IdAula=${idAula}`)).html);
  }

  // Correlativas del plan (Académico > Correlativas): misma elección de plan que el historial.
  async correlativas(plan?: string): Promise<Correlativas> {
    const path = '/HistorialAcademico/Plan_Acedemico.aspx?VieneDe=Correlativa';
    const { planes, form } = parsePlanes((await this.client.get(path)).html);
    const elegido = plan ? planes.find((p) => p.plan === plan) : (planes.find((p) => /activa/i.test(p.estado)) ?? planes[0]);
    if (!elegido) throw new Error(plan ? `No existe el plan ${plan}` : 'No se encontraron carreras');
    return parseCorrelativas((await this.client.postback(path, form, elegido.postbackTarget)).html);
  }

  // Carreras/planes de la persona (una sola lectura, sin el historial completo).
  async carreras(): Promise<{ carrera: string; plan: string; estado: string }[]> {
    const { planes } = parsePlanes((await this.client.get('/HistorialAcademico/Plan_Acedemico.aspx')).html);
    return planes.map(({ carrera, plan, estado }) => ({ carrera, plan, estado }));
  }

  async historial(plan?: string): Promise<Historial & { carrera: string; plan: string }> {
    const path = '/HistorialAcademico/Plan_Acedemico.aspx';
    const { planes, form } = parsePlanes((await this.client.get(path)).html);
    const elegido = plan ? planes.find((p) => p.plan === plan) : (planes.find((p) => /activa/i.test(p.estado)) ?? planes[0]);
    if (!elegido) throw new Error(plan ? `No existe el plan ${plan}` : 'No se encontraron carreras');
    const page = await this.client.postback(path, form, elegido.postbackTarget);
    return { carrera: elegido.carrera, plan: elegido.plan, ...parseHistorial(page.html) };
  }

  async cuenta(): Promise<Cuenta> {
    return parseCuenta((await this.client.get('/Contenidos/CuentaCorrientes.aspx')).html);
  }

  async planificacion(idAula: string): Promise<Planificacion> {
    if (!ID.test(idAula)) throw new Error('idAula inválido');
    return parsePlanificacion((await this.client.get(`/PlanificacionClases/MiSemana.aspx?IdAula=${idAula}`)).html);
  }

  // Planificación de todas las materias de cursada regular del período más reciente.
  async planificaciones(): Promise<(Planificacion & { idAula: string })[]> {
    const { aulas } = await this.cursada();
    const regulares = aulas.filter((a) => /cursada regular/i.test(a.seccion));
    return Promise.all(regulares.map(async (a) => ({ idAula: a.idAula, ...(await this.planificacion(a.idAula)), materia: a.materia })));
  }

  // Home: banners, novedades y agenda. Y cada novedad con sus adjuntos.
  async home(): Promise<Home> {
    return parseHome((await this.client.get('/HomeWC.aspx')).html);
  }

  async novedad(id: string): Promise<Novedad> {
    if (!ID.test(id)) throw new Error('id de novedad inválido');
    return parseNovedad((await this.client.get(`/MiContenido/Novedades.aspx?Id=${id}&EsDC=False`)).html, id);
  }

  // Agenda completa de eventos (charlas, reuniones informativas, talleres) y el detalle de uno.
  async eventos(): Promise<EventoAgenda[]> {
    return parseEventos((await this.client.get('/MiContenido/Eventos.aspx?EsActiv=False')).html);
  }

  async evento(id: string): Promise<Evento> {
    if (!ID.test(id)) throw new Error('id de evento inválido');
    return parseEvento((await this.client.get(`/MiContenido/Agenda.aspx?Id=${id}&EsActiv=False`)).html, id);
  }

  // Clases de consulta de la carrera (Mi cursada > Clases de consulta): dos postbacks (carrera, materia).
  async clasesDeConsulta(materia?: string): Promise<ClasesDeConsulta> {
    const path = '/Contenidos/MisClasesApoyo.aspx';
    const p0 = parseClasesDeConsulta((await this.client.get(path)).html);
    const carrera = p0.carreras[0];
    if (!carrera) return { ...p0, aviso: 'WebCampus no muestra ninguna carrera para buscar clases de consulta.' };
    const ddlCarrera = Object.keys(p0.form).find((k) => k.endsWith('$ddlCarrera')) ?? 'ctl00$ContentPlaceHolderMain$ddlCarrera';
    const p1 = parseClasesDeConsulta((await this.client.postback(path, { ...p0.form, [ddlCarrera]: carrera.id }, ddlCarrera)).html);
    if (!p1.materias.length) return { ...p1, carrera: carrera.nombre, aviso: 'No hay clases de consulta programadas para tu carrera en este momento.' };
    if (!materia) return { ...p1, carrera: carrera.nombre, aviso: 'Pasá subject (código o parte del nombre) para ver días y horarios.' };
    // Las opciones vienen como "3.1.024 - MATEMÁTICA DISCRETA": por código, o por nombre con la regla de nombres.ts.
    const porCodigo = p1.materias.filter((m) => m.id === materia || m.nombre.split(' ')[0] === materia);
    const sinCodigo = (nombre: string) => nombre.replace(/^\S+ - /, '');
    const candidatas = porCodigo.length ? porCodigo : buscarPorNombre(p1.materias, (m) => sinCodigo(m.nombre), materia);
    if (!candidatas.length) return { ...p1, carrera: carrera.nombre, aviso: `"${materia}" no está entre las materias con clases de consulta.` };
    if (candidatas.length > 1) return { ...p1, carrera: carrera.nombre, aviso: `"${materia}" coincide con varias materias con clases de consulta: ${candidatas.map((m) => m.nombre).join('; ')}. Preguntale al estudiante cuál y pasá el código.` };
    const elegida = candidatas[0]!;
    const ddlMateria = Object.keys(p1.form).find((k) => k.endsWith('$ddlMateria')) ?? 'ctl00$ContentPlaceHolderMain$ddlMateria';
    const p2 = parseClasesDeConsulta((await this.client.postback(path, { ...p1.form, [ddlCarrera]: carrera.id, [ddlMateria]: elegida.id }, ddlMateria)).html);
    // Una sola, pero no por el nombre entero: se dice, para que no pase por la que se pidió.
    const enParte = !porCodigo.length && coincideNombre(sinCodigo(elegida.nombre), materia) === 'parcial';
    return { ...p2, carrera: carrera.nombre, materia: elegida.nombre, ...(enParte && { aviso: `"${materia}" no es el nombre entero de ninguna materia con clases de consulta: van las de ${elegida.nombre}, la única que coincide en parte.` }) };
  }

  // Un archivo publicado en WebCampus (adjunto de una novedad): solo rutas del propio sitio.
  async archivo(path: string): Promise<{ nombre: string; bytes: Uint8Array }> {
    const u = new URL(path, WEBCAMPUS);
    // La ruta se compara tal como se pide: sin separadores, "%" ni caracteres de control codificados.
    const clara = !/%(2f|5c|25|[01][0-9a-f])/i.test(u.pathname);
    if (u.origin !== WEBCAMPUS || !clara || !/^\/DocsDownload\//i.test(u.pathname)) throw new Error('Solo se leen adjuntos publicados en WebCampus.');
    const page = await this.client.get(u.pathname + u.search);
    return { nombre: decodeURIComponent(u.pathname.split('/').pop() ?? 'archivo'), bytes: page.bytes };
  }

  // La imagen de un banner del home: solo de WebCampus y solo si los bytes son de una imagen.
  async imagenBanner(url: string): Promise<{ mimeType: string; bytes: Uint8Array }> {
    const u = new URL(url, WEBCAMPUS);
    if (u.origin !== WEBCAMPUS) throw new Error('Solo se bajan imágenes de banners publicadas en WebCampus.');
    const b = (await this.client.get(u.pathname + u.search)).bytes;
    const mimeType =
      b[0] === 0x89 && b[1] === 0x50 ? 'image/png'
      : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg'
      : b[0] === 0x47 && b[1] === 0x49 ? 'image/gif'
      : b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? 'image/webp'
      : null;
    if (!mimeType) throw new Error('WebCampus no devolvió una imagen.');
    return { mimeType, bytes: b };
  }

  // Programa oficial de cualquier materia, por código (programas.ts).
  programa(codigo: string, modalidad?: Modalidad): Promise<Programa> {
    return leerPrograma(this.client, codigo, modalidad);
  }

  async docentes(idAula: string): Promise<Docente[]> {
    return (await this.integrantes(idAula)).docentes;
  }

  // Docentes y nombres del resto del curso (ver parseIntegrantes: `otros` no se devuelve ni se guarda).
  async integrantes(idAula: string): Promise<{ docentes: Docente[]; otros: string[] }> {
    if (!ID.test(idAula)) throw new Error('idAula inválido');
    return parseIntegrantes((await this.client.get(`/Integrantes/Integrantes.aspx?IdAula=${idAula}`)).html);
  }

  // linkProgramacion: path con IdUsuario que da el sitio de inscripciones.
  async ofertaMaterias(linkProgramacion: string): Promise<{ codigo: string; nombre: string }[]> {
    return parseOferta((await this.client.get(linkProgramacion)).html).materias;
  }

  async oferta(linkProgramacion: string, materia: string): Promise<ClaseOfertada[]> {
    const inicial = parseOferta((await this.client.get(linkProgramacion)).html);
    if (!inicial.materias.some((m) => m.codigo === materia)) {
      const motivo = `La materia ${materia} no está en la programación de tu carrera para este cuatrimestre`;
      throw conMotivo(new ErrorDeUso(`${motivo}.`), motivo);
    }
    const ddl = Object.keys(inicial.form).find((k) => k.endsWith('$ddlMateria'));
    if (!ddl) throw new Error('No encontré el filtro de materia en la Programación de Clases.');
    let page = parseOferta(
      (await this.client.postback(linkProgramacion, { ...inicial.form, [ddl]: materia }, ddl)).html,
    );
    const clases = [...page.clases];
    for (let i = 0; i < 30 && page.siguientePagina; i++) {
      page = parseOferta((await this.client.postback(linkProgramacion, page.form, page.siguientePagina)).html);
      clases.push(...page.clases);
    }
    return clases.filter((c) => c.codigo === materia || c.codigo.replace(/^[A-Z]/, '') === materia);
  }

  // Todos los Excel de "Exámenes Previos" que haya en las novedades. Lo que falla se anota y no frena
  // al resto; la sesión vencida sí.
  async cronogramasPrevios(): Promise<CronogramasPrevios> {
    const ids = new Set<string>();
    for (const p of ['/HomeWC.aspx', '/MiContenido/Novedades.aspx?EsDC=False']) {
      parseLinksNovedades((await this.client.get(p)).html).forEach((id) => ids.add(id));
    }
    const leidos = new Map<string, Cronograma | null>(); // null: no se pudo leer
    const fallas: { error: unknown; aviso: string }[] = [];
    const intentar = async <T>(aviso: string, fn: () => Promise<T>): Promise<T | null> => {
      try {
        return await fn();
      } catch (error) {
        if (error instanceof SessionExpiredError) throw error;
        fallas.push({ error, aviso });
        return null;
      }
    };
    for (const id of ids) {
      const html = await intentar(`No se pudo abrir la novedad ${id} de WebCampus: si tenía un cronograma de previos, falta acá.`, async () =>
        (await this.client.get(`/MiContenido/Novedades.aspx?Id=${id}&EsDC=False`)).html);
      if (html === null) continue;
      for (const path of parseAdjuntosPrevios(html)) {
        if (leidos.has(path)) continue;
        leidos.set(path, await intentar(`No se pudo leer ${path.split('/').pop()}: faltan sus mesas. Está en las novedades de WebCampus.`, async () =>
          cronograma(path, await parsePreviosXlsx((await this.client.get(path)).bytes), parseActualizado(html))));
      }
    }
    const buenos = [...leidos.values()].filter((c) => c !== null);
    if (!buenos.length) throw fallas[0]?.error ?? new Error('No encontré una novedad con el cronograma de exámenes previos publicado.');
    const { cronogramas, avisos } = vigentes(buenos);
    return { cronogramas, avisos: [...fallas.map((f) => f.aviso), ...avisos], incompleto: fallas.length > 0 };
  }

  // Los exámenes de todos los cronogramas publicados. Sin filtros, los de las materias con final
  // pendiente o que estás cursando. Quien tenga una copia de lo publicado o del historial la pasa.
  async examenesPrevios(
    consulta?: string,
    leer: { publicado(): Promise<CronogramasPrevios>; historial(): Promise<Historial> } = { publicado: () => this.cronogramasPrevios(), historial: () => this.historial() },
  ): Promise<ExamenesPrevios> {
    const { cronogramas, avisos } = await leer.publicado();
    const todos: ExamenConCronograma[] = cronogramas.flatMap((c) => c.examenes.map((e) => ({ ...e, cronograma: c.archivo })));
    const comun = {
      cronogramas: cronogramas.map(({ examenes: _e, ...c }) => c),
      ...(avisos.length ? { avisos } : {}),
    };
    const h = await leer.historial();
    const situacion = (e: ExamenPrevio) => h.materias.find((m) => coincide(e, m.codigo))?.situacion;

    if (consulta) {
      const encontrados = todos.filter((e) => coincide(e, consulta));
      // Por nombre hay homónimos de otras carreras ("Gestión de las Personas…"): primero los de tu plan.
      const deTuPlan = encontrados.filter((e) => situacion(e));
      const examenes = (deTuPlan.length ? deTuPlan : encontrados).map((e) => ({ ...e, tuSituacion: situacion(e) }));
      return {
        ...comun,
        filtro: deTuPlan.length ? `${consulta} (solo materias de tu plan)` : `${consulta} (ninguna es de tu plan; se muestran todas)`,
        examenes,
      };
    }
    const mias = h.materias.filter((m) => m.situacion === 'final_pendiente' || m.situacion === 'cursando');
    return {
      ...comun,
      filtro: `tus materias con final pendiente o cursando: ${mias.map((m) => m.codigo).join(', ')}`,
      examenes: todos.filter((e) => mias.some((m) => coincide(e, m.codigo))).map((e) => ({ ...e, tuSituacion: situacion(e) })),
    };
  }
}
