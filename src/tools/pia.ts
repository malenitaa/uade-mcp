// pia_class_search y pia_prepare_enrollment (lectura), uade_open_enrollment_site, pia_pack_search y
// pia_equivalence_simulation (abren una ventana) y
// pia_add_to_cart (escritura: permiso propio, confirmación de la persona por elicitation, y se detiene
// en la pantalla final: Finalizar lo aprieta la persona).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Permission } from '../auth/permissions.js';
import { cache, TTL } from '../cache/cache.js';
import { Inscripciones } from '../sources/inscripciones/index.js';
import { abrirInscripciones, paginaInscripciones, type UsoPestana } from '../auth/login.js';
import { ConfirmationError } from '../auth/confirm.js';
import type { Page } from 'playwright-core';
import { llevarAFinalizar } from '../sources/pia/navegador.js';
import { llevarAFinalExamen } from '../sources/pia/navegador-examen.js';
import { buscarPacks } from '../sources/pia/packs.js';
import { simularEquivalencias } from '../sources/pia/equivalencias.js';
import { ErrorDeUso } from '../error-de-uso.js';
import { elegibilidad } from '../sources/planificador/elegibilidad.js';
import { resumenClase, resumenPrevio } from '../sources/pia/alta.js';
import { Pia } from '../sources/pia/index.js';
import { WebCampus } from '../sources/webcampus/index.js';
import { READ_ONLY, run, toArgentineDates } from './common.js';
import { UNTRUSTED_NOTE } from '../untrusted.js';
import { avisoDeCopia, leerVentanas } from './ventanas.js';
import { MATERIA, PLAN } from '../codigos.js';

const CONFIRMAR_MS = 5 * 60_000;

export function registerPiaTools(
  server: McpServer,
  granted: ReadonlySet<Permission>,
  wc = new WebCampus(),
  insc = new Inscripciones(),
  pia = new Pia(),
  abrir: () => Promise<void> = abrirInscripciones,
  pagina: (uso?: UsoPestana) => Promise<Page> = paginaInscripciones,
): void {
  // Si dos tools manejan la ventana a la vez, una puede navegar debajo de la otra (y lo que la persona
  // confirmó puede no ser lo que hay en pantalla). Exámenes y materias tienen cada uno su pestaña, pero
  // no se sabe si PIA acepta dos recorridos a la vez (#176). De a una.
  let ventanaEnUso = false;
  const conVentana = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (ventanaEnUso) throw new ErrorDeUso('Hay otra operación en curso en la ventana de inscripciones (puede estar esperando tu confirmación). Terminala o cancelala y volvé a pedirlo.');
    ventanaEnUso = true;
    try {
      return await fn();
    } finally {
      ventanaEnUso = false;
    }
  };
  // Lo que una tool arma con una copia que no se pudo actualizar lo dice, con la fecha de la copia:
  // en la respuesta y también si termina en error ("no hay ninguna ventana abierta" según esa copia).
  // Va en avisoDeCopia: `aviso` queda para la marca de texto ajeno (UNTRUSTED_NOTE).
  const conAvisos = async (fn: (avisos: Set<string>) => Promise<string | object>): Promise<string | object> => {
    const avisos = new Set<string>();
    let r: string | object;
    try {
      r = await fn(avisos);
    } catch (err) {
      if (avisos.size && err instanceof Error) err.message = [err.message, ...avisos].join(' ');
      throw err;
    }
    if (!avisos.size) return r;
    return typeof r === 'string' ? [r, ...avisos].join('\n') : { ...r, avisoDeCopia: [...avisos].join(' ') };
  };
  const leido = <V>(avisos: Set<string>, que: string, r: { value: V; actualizado: string }): V => {
    const aviso = avisoDeCopia(que, r.actualizado);
    if (aviso) avisos.add(aviso);
    return r.value;
  };
  const ventanas = async (avisos: Set<string>) => {
    const r = await leerVentanas(insc);
    if (r.aviso) avisos.add(r.aviso);
    return r.ventanas;
  };
  const fuentesClase = (avisos: Set<string>) => ({
    ventanas: () => ventanas(avisos),
    oferta: async (materia: string) => leido(avisos, 'la programación de clases sale', await cache.get(`oferta:${materia}`, TTL.medio, async () => wc.oferta(await insc.linkProgramacion(), materia))),
  });
  const fuentesPrevio = (avisos: Set<string>) => ({
    ventanas: () => ventanas(avisos),
    examenes: async (materia: string) => leido(avisos, 'el cronograma de previos sale', await cache.get(`previos:${materia}`, TTL.medio, () => wc.examenesPrevios(materia))).examenes.filter((e) => e.codigo === materia || e.codigo.replace(/^[A-Z]/, '') === materia),
    puedeRendir: async (materia: string) => {
      const [h, c] = await Promise.all([cache.get('historial:', TTL.dia, () => wc.historial()), cache.get('correlativas:', TTL.semana, () => wc.correlativas())]);
      const e = elegibilidad(leido(avisos, 'el historial sale', h).materias, leido(avisos, 'las correlativas salen', c));
      if (e.rendir.some((m) => m.codigo === materia)) return { ok: true };
      // Regularidad vencida: UADE puede dar prórrogas, así que no se rechaza, pero tampoco se da por bueno.
      const v = e.rendirVencidas.find((m) => m.codigo === materia);
      if (v) return { ok: true, aviso: `OJO: ${v.calculado ? 'la regularidad de esta materia habría vencido (WebCampus no publica la fecha: está calculada a 2 años de la regularización)' : 'según WebCampus la regularidad de esta materia venció'}: ${toArgentineDates(v.venceRegularidad)}. No se pudo confirmar que puedas rendirla: consultalo antes de inscribirte (la inscripción a examen se factura y no se puede dar de baja).` };
      const b = e.rendirBloqueadas.find((m) => m.codigo === materia);
      if (b) return { ok: false, motivo: `faltan aprobar ${b.faltan!.join(', ')}` };
      const s = h.value.materias.find((m) => m.codigo === materia)?.situacion;
      return { ok: false, motivo: s ? `la materia figura como ${s.replace('_', ' ')}, no como final pendiente` : 'no está en tu plan' };
    },
  });

  server.registerTool(
    'pia_class_search',
    {
      title: 'Search classes in PIA (enrollment system)',
      description:
        'Read-only. Opens an open enrollment window in PIA (default: the first open one; or pass part of its name, e.g. "Verano") and searches the classes of up to 6 subjects there: campus, shift, weekdays, time, dates, free seats (vacantes), how it is passed, and the conditions PIA makes you accept for that class (e.g. intensive courses with fee retention on withdrawal). Also tells why a subject has no classes ("Sin Clases en el Período"). shift is required when the window offers more than one. Nothing is added to the cart.',
      inputSchema: {
        subjects: z.array(z.string().regex(MATERIA)).min(1).max(6),
        window: z.string().max(60).optional().describe('part of the window name'),
        shift: z.string().max(20).optional().describe('e.g. MAÑANA, NOCHE, INTENSIVO'),
        days: z.array(z.enum(['L', 'M', 'MI', 'J', 'V', 'S'])).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ subjects, window, shift, days }) =>
      run(granted, 'pia.leer', () => conAvisos(async (avisos) => {
        const abiertas = (await ventanas(avisos)).filter((v) => v.tipo === 'inscripcion' && v.abierta && v.link);
        const ventana = window ? abiertas.find((v) => v.nombre.toLowerCase().includes(window.toLowerCase())) : abiertas[0];
        if (!ventana?.link) {
          throw new Error(abiertas.length ? `No hay una ventana abierta que se llame "${window}". Abiertas: ${abiertas.map((v) => v.nombre).join('; ')}.` : 'No hay ninguna ventana de inscripción abierta ahora.');
        }
        const key = `pia:${ventana.nombre}:${[...subjects].sort().join(',')}:${shift ?? ''}:${(days ?? []).join('')}`;
        const r = await cache.get(key, TTL.corto, () => pia.buscar(ventana.link!, { materias: subjects, turno: shift, dias: days }));
        const { clases, materias, ...resto } = r.value;
        return {
          actualizado: r.actualizado,
          ventana: ventana.nombre,
          ...resto,
          materias: materias.map((m) => ({ codigo: m.codigo, materia: m.materia, anio: m.anio, regimen: m.regimen, estado: m.info ?? (m.chk ? 'con clases' : 'no elegible') })),
          clases: clases.map(({ claseId: _id, btnAlta: _b, ...c }) => c),
          aviso: UNTRUSTED_NOTE,
        };
      })),
  );

  server.registerTool(
    'pia_prepare_enrollment',
    {
      title: 'Enrollment summary (nothing is sent)',
      description:
        'Read-only. What enrolling in a given class or exam would cost and until when it can be withdrawn, before enrolling. kind "class": checks an open subject window and returns the exact summary for that class (code + class number from webcampus_class_offering / the planner). kind "exam": checks the previos window is open, that the student can sit it (transcript + prerequisites) and returns the exam dates from the official schedule. Both say what happens on Finalizar (charges, seat, whether it can be withdrawn). Show the summary verbatim. Nothing is enrolled; to continue, uade_open_enrollment_site.',
      inputSchema: {
        kind: z.enum(['class', 'exam']),
        subject: z.string().regex(MATERIA),
        classNumber: z.string().regex(/^\d+$/).optional().describe('required for kind "class"'),
      },
      annotations: READ_ONLY,
    },
    ({ kind, subject, classNumber }) =>
      run(granted, 'pia.leer', () => conAvisos(async (avisos) => {
        if (kind === 'exam') return resumenPrevio(fuentesPrevio(avisos), subject);
        if (!classNumber) throw new Error('Para una materia hace falta el número de clase (classNumber).');
        return resumenClase(fuentesClase(avisos), subject, classNumber);
      })),
  );

  server.registerTool(
    'uade_open_enrollment_site',
    {
      title: 'Open the enrollment site for the student',
      description:
        'Opens inscripciones.uade.edu.ar in a visible browser window on the student\'s computer, already signed in, at the list of enrollment windows. It does not navigate further or click anything else: the student enrolls and presses Finalizar themselves. Call it only when the student asks to enroll, after showing the pia_prepare_enrollment summary, and tell them which window and class/exam to pick.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    () =>
      run(granted, 'pia.leer', async () => {
        await conVentana(abrir);
        return 'Se abrió la ventana de Inscripciones con tu sesión. Elegí la ventana (materias o exámenes previos) → ¡INSCRIBITE!, buscá la materia, agregá la clase o el examen al carrito, confirmá, aceptá términos y condiciones y revisá la última pantalla (arancel y vencimiento) antes de apretar Finalizar.';
      }),
  );

  server.registerTool(
    'pia_pack_search',
    {
      title: 'Annual subject packs offered in PIA',
      description:
        'Opens the open "Packs" enrollment window in PIA in a visible browser window and searches the annual packs for a shift and academic year: each pack with its campus and free seats (vacantes), and the classes inside it (class number, subject, weekday, time, dates, term and how it is passed). PIA shows a browser "Sign in" box (UADE user and password) that the student completes; this server never sees it. Nothing is added to the cart. The pack contents are also in the enrollment schedule PDFs (uade_academic_calendar, topic inscripciones, filter pack) without signing in; use this tool for free seats and class numbers.',
      inputSchema: {
        shift: z.string().min(3).max(20).describe('e.g. MAÑANA, TARDE, NOCHE'),
        year: z.number().int().min(1).max(4).describe('academic year of the pack, 1 to 4'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ shift, year }) =>
      run(granted, 'pia.leer', () => conAvisos(async (avisos) => {
        const ventana = (await ventanas(avisos)).find((v) => v.tipo === 'pack' && v.abierta && v.link);
        if (!ventana?.link) throw new ErrorDeUso('No hay una ventana de inscripción a packs abierta ahora (mirá uade_enrollment_windows).');
        const r = await conVentana(async () => buscarPacks(await pagina(), ventana.link!, { turno: shift, anio: year }));
        return { ventana: ventana.nombre, ...r, nota: 'Nada se agregó al carrito. La ventana de PIA queda abierta.', aviso: UNTRUSTED_NOTE };
      })),
  );

  server.registerTool(
    'pia_equivalence_simulation',
    {
      title: 'Simulate which subjects would be recognized in another degree',
      description:
        'For a student thinking of switching degree (or plan): runs UADE\'s own "Simulación de Equivalencias" (WebCampus › Académico › Consultas, a PIA page) in a visible browser window and returns, per year of the destination plan, each subject with its status: reconocida (recognized with what the student already passed), pendiente (there is an origin subject, not passed yet; condicion carries PIA\'s own text, APROBADA / NO APROBADA / empty) or sin_equivalencia (would have to be taken), plus totals. The site asks for a secure sign-in in a small Microsoft window that the student completes when asked; this server never sees it. Always the signed-in student\'s own record. When avisoDePia is not null (e.g. the equivalences between those two plans are being updated), lead with it: the table may be incomplete. It is a simulation with the equivalences in force today, not a resolution, and it starts no procedure: say so, and pass on the cartelDePia text (the notice PIA shows when entering: which equivalences apply and where to ask).',
      inputSchema: {
        destination: z.string().min(2).max(80).optional().describe('destination degree: part of its name (e.g. "ingeniería en informática") or its PIA code; if several match, the error lists the codes'),
        destinationPlan: z.string().regex(PLAN).optional().describe('destination plan code, instead of destination'),
        originPlan: z.string().regex(PLAN).optional().describe('only if the student has more than one plan'),
        detail: z.boolean().default(false).describe('true: every subject of the destination plan; false: totals and the lists by status'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ destination, destinationPlan, originPlan, detail }) =>
      run(granted, 'pia.leer', async () => {
        const r = await conVentana(async () => simularEquivalencias(await pagina(), { destino: destination, planDestino: destinationPlan, planOrigen: originPlan }));
        const todas = r.anios.flatMap((a) => a.materias.map((m) => ({ ...m, anio: a.anio })));
        const de = (e: string) => todas.filter((m) => m.estado === e);
        const nota = 'Es una simulación con las equivalencias vigentes hoy, no una resolución; no inicia ningún trámite. La ventana queda abierta.';
        const base = { origen: r.origen, destino: r.destino, totales: { materias: todas.length, reconocidas: de('reconocida').length, pendientes: de('pendiente').length, sinEquivalencia: de('sin_equivalencia').length } };
        if (detail) return { ...base, avisoDePia: r.mensaje, anios: r.anios, cartelDePia: r.aviso, nota, aviso: UNTRUSTED_NOTE };
        const corta = (m: (typeof todas)[number]) => `${m.codigo} ${m.materia} (${m.anio.toLowerCase()})`;
        const por = (m: (typeof todas)[number]) => (m.origen && m.origen.codigo !== m.codigo ? ` ← ${m.origen.codigo} ${m.origen.materia}` : '');
        return {
          ...base,
          reconocidas: de('reconocida').map((m) => corta(m) + por(m)),
          pendientes: de('pendiente').map((m) => corta(m) + por(m) + (m.condicion ? ` [${m.condicion}]` : '')),
          sinEquivalencia: de('sin_equivalencia').map(corta),
          avisoDePia: r.mensaje, cartelDePia: r.aviso, nota, aviso: UNTRUSTED_NOTE,
        };
      }),
  );

  // La confirmación la da la persona en un diálogo del cliente (elicitation): el modelo no puede
  // contestarlo. Sin esa capacidad del cliente, la tool no abre nada.
  // Hay condiciones y aranceles para leer: el tope por defecto del SDK (60 s) no alcanza.
  // Con la señal de la llamada: si el cliente la corta (su tope suele ser menor), el diálogo se
  // cancela y un "sí" que llegue después no agrega nada.
  const confirmarCon = (signal: AbortSignal) => async (resumen: string): Promise<boolean> => {
    const r = await server.server.elicitInput({
      message: `${resumen}\n\n¿Confirmás?`,
      requestedSchema: {
        type: 'object',
        properties: { confirmo: { type: 'boolean', title: 'Sí, agregá esta clase al carrito y llevame a la pantalla final', default: false } },
        required: ['confirmo'],
      },
    }, { timeout: CONFIRMAR_MS, signal }).catch((err: unknown) => {
      if ((err as { code?: number }).code === ErrorCode.RequestTimeout) throw new ConfirmationError(`No llegó tu confirmación en ${CONFIRMAR_MS / 60_000} minutos. No se agregó nada al carrito: si todavía querés, volvé a pedirlo.`);
      throw err;
    });
    return r.action === 'accept' && r.content?.confirmo === true;
  };

  server.registerTool(
    'pia_add_to_cart',
    {
      title: 'Add a class or an exam to the PIA cart and stop at the final screen',
      description:
        'Write (needs the pia.carrito permission). In the visible browser window on the student\'s computer, with their session, it walks PIA and, after the student confirms in a dialog that shows exactly what will be added, puts that one item in the cart and continues to the final screen, where it stops and returns what that screen shows. kind "class" (subject + classNumber from webcampus_class_offering / the planner; shift when the window offers more than one): subject window → cart → final screen with cart, fee summary with amounts and due dates, terms. kind "exam" (subject; classNumber only if PIA offers more than one exam class): previos window → cart → "Terminos y Condiciones" screen (text + checkbox, then Continuar leads to "Cálculo de Aranceles" with fee type and payment plan; if PIA skips the terms it returns the fees). It never ticks terms nor presses Continuar or Finalizar: the student does that in the window. One item per call, one call at a time. An exam and a class each stay open in their own tab, so for one of each call it twice and tell the student that both tabs are waiting. A second item of the same kind reuses its tab and replaces that final screen: first ask the student to finish or discard the one that is open. Show the pia_prepare_enrollment summary first.',
      inputSchema: {
        kind: z.enum(['class', 'exam']).default('class'),
        subject: z.string().regex(MATERIA),
        classNumber: z.string().regex(/^\d+$/).optional().describe('required for kind "class"'),
        window: z.string().max(60).optional().describe('part of the window name'),
        shift: z.string().max(20).optional().describe('kind "class": e.g. MAÑANA, NOCHE, INTENSIVO'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ kind, subject, classNumber, window, shift }, extra) =>
      run(granted, 'pia.carrito', () => conAvisos(async (avisos) => {
        const confirmar = confirmarCon(extra.signal);
        if (!server.server.getClientCapabilities()?.elicitation) {
          throw new ConfirmationError('Tu cliente MCP no soporta confirmaciones (elicitation), así que no se puede agregar nada al carrito. Usá uade_open_enrollment_site y hacelo en la ventana.');
        }
        const tipo = kind === 'exam' ? 'examenes' : 'inscripcion';
        const abiertas = (await ventanas(avisos)).filter((v) => v.tipo === tipo && v.abierta && v.link);
        const ventana = window ? abiertas.find((v) => v.nombre.toLowerCase().includes(window.toLowerCase())) : abiertas[0];
        if (!ventana?.link) {
          throw new Error(abiertas.length ? `No hay una ventana abierta que se llame "${window}". Abiertas: ${abiertas.map((v) => v.nombre).join('; ')}.` : `No hay ninguna ventana de inscripción a ${kind === 'exam' ? 'exámenes previos' : 'materias'} abierta ahora.`);
        }
        const pantalla = 'Nada se envió: la persona revisa la pantalla final en la ventana y aprieta Finalizar si está de acuerdo (o Cancelar / Volver, o borra del carrito).';
        if (kind === 'exam') {
          const resumen = await resumenPrevio(fuentesPrevio(avisos), subject);
          const link = ventana.link;
          const r = await conVentana(async () => llevarAFinalExamen(await pagina('examenes'), link, { codigo: subject, clase: classNumber }, (detalle) => confirmar(`${resumen}\n\n${detalle}`)));
          return r.pantalla === 'terminos'
            ? { ventana: ventana.nombre, pantalla: 'La ventana quedó en "Terminos y Condiciones" de PIA (Paso 3). Nada se envió: la persona lee las condiciones, marca la tilde y aprieta Continuar si está de acuerdo; después viene "Cálculo de Aranceles" con Finalizar (o Cancelar).', avisoDePia: r.avisoPia, examen: r.clase, terminos: r.terminos, aviso: UNTRUSTED_NOTE }
            : { ventana: ventana.nombre, pantalla: `La ventana quedó en "Cálculo de Aranceles" de PIA. ${pantalla}`, avisoDePia: r.avisoPia, examen: r.clase, aranceles: r.aranceles, aviso: UNTRUSTED_NOTE };
        }
        if (!classNumber) throw new Error('Para una materia hace falta el número de clase (classNumber).');
        // Valida contra la oferta que la clase existe y arma el mismo resumen que pia_prepare_enrollment.
        const resumen = await resumenClase(fuentesClase(avisos), subject, classNumber);
        const link = ventana.link;
        const { form: _form, ...final } = await conVentana(async () => llevarAFinalizar(await pagina('materias'), link, { codigo: subject, clase: classNumber, turno: shift }, (detalle) => confirmar(`${resumen}\n\n${detalle}`)));
        return {
          ventana: ventana.nombre,
          pantalla: `La ventana quedó en la pantalla final de PIA (carrito, Resumen Arancelario y términos). ${pantalla}`,
          carrito: final.pendientes.map(({ btnBorrar: _b, ...p }) => p),
          resumenArancelario: final.aranceles,
          terminosYCondiciones: final.terminos,
          aviso: UNTRUSTED_NOTE,
        };
      })),
  );

}
