// pia_class_search (lectura, en la ventana visible), pia_prepare_enrollment (lectura), uade_open_enrollment_site (abre una ventana) y
// pia_add_to_cart (escritura: permiso propio, confirmación de la persona por elicitation, y se detiene
// en la pantalla final: Finalizar lo aprieta la persona).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Permission } from '../auth/permissions.js';
import { cache, TTL } from '../cache/cache.js';
import { Inscripciones } from '../sources/inscripciones/index.js';
import { abrirInscripciones, paginaInscripciones } from '../auth/login.js';
import { ConfirmationError } from '../auth/confirm.js';
import type { Page } from 'playwright-core';
import { llevarAFinalizar } from '../sources/pia/navegador.js';
import { llevarAFinalExamen } from '../sources/pia/navegador-examen.js';
import { elegibilidad } from '../sources/planificador/elegibilidad.js';
import { resumenClase, resumenPrevio } from '../sources/pia/alta.js';
import { buscarClases, leerMaterias, linkDeVentana } from '../sources/pia/lector.js';
import { WebCampus } from '../sources/webcampus/index.js';
import { READ_ONLY, run } from './common.js';

export function registerPiaTools(
  server: McpServer,
  granted: ReadonlySet<Permission>,
  wc = new WebCampus(),
  insc = new Inscripciones(),
  abrir: () => Promise<void> = abrirInscripciones,
  pagina: () => Promise<Page> = paginaInscripciones,
): void {
  const ventanas = async () => (await cache.get('ventanas', TTL.corto, () => insc.ventanas())).value;
  const fuentesClase = {
    ventanas,
    oferta: async (materia: string) => (await cache.get(`oferta:${materia}`, TTL.medio, async () => wc.oferta(await insc.linkProgramacion(), materia))).value,
  };
  const fuentesPrevio = {
    ventanas,
    examenes: async (materia: string) => (await cache.get(`previos:${materia}`, TTL.medio, () => wc.examenesPrevios(materia))).value.examenes.filter((e) => e.codigo === materia || e.codigo.replace(/^[A-Z]/, '') === materia),
    puedeRendir: async (materia: string) => {
      const [h, c] = await Promise.all([cache.get('historial:', TTL.dia, () => wc.historial()), cache.get('correlativas:', TTL.semana, () => wc.correlativas())]);
      const e = elegibilidad(h.value.materias, c.value);
      if (e.rendir.some((m) => m.codigo === materia)) return { ok: true };
      const b = e.rendirBloqueadas.find((m) => m.codigo === materia);
      if (b) return { ok: false, motivo: `faltan aprobar ${b.faltan!.join(', ')}` };
      const s = h.value.materias.find((m) => m.codigo === materia)?.situacion;
      return { ok: false, motivo: s ? `la materia figura como ${s.replace('_', ' ')}, no como final pendiente` : 'no está en tu plan' };
    },
  };

  server.registerTool(
    'pia_class_search',
    {
      title: 'Subjects and classes offered in a PIA enrollment window',
      description:
        'Reads PIA (the enrollment system) in the visible browser window on the student\'s computer, with their session; it writes nothing and adds nothing to the cart. Opens an open subject window (default: the first open one; or pass part of its name, e.g. "Verano" or "MRI"). Without subjects it lists every subject of the degree in that window with its state: "con clases" (PIA lets you pick it), "Sin Clases en el Período", or why it is not eligible; use it to answer "which subjects are offered this summer". With subjects (up to 6 codes) it searches their classes: campus, shift, weekdays, time, dates, free seats (vacantes), how it is passed, and the conditions PIA makes you accept for that class (e.g. intensive courses with fee retention on withdrawal). shift is required when the window offers more than one.',
      inputSchema: {
        subjects: z.array(z.string().regex(/^[A-Z]?\d+(\.\d+)+$/)).min(1).max(6).optional().describe('omit to list the subjects of the window'),
        window: z.string().max(60).optional().describe('part of the window name'),
        shift: z.string().max(20).optional().describe('e.g. MAÑANA, NOCHE, INTENSIVO'),
        days: z.array(z.enum(['L', 'M', 'MI', 'J', 'V', 'S'])).optional(),
      },
      // Abre una ventana visible (como uade_open_enrollment_site): no se anuncia como solo lectura.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ subjects, window, shift, days }) =>
      run(granted, 'pia.leer', async () => {
        const ventanas = (await cache.get('ventanas', TTL.corto, () => insc.ventanas())).value;
        const abiertas = ventanas.filter((v) => v.tipo === 'inscripcion' && v.abierta && v.link);
        const ventana = window ? abiertas.find((v) => v.nombre.toLowerCase().includes(window.toLowerCase())) : abiertas[0];
        if (!ventana?.link) {
          throw new Error(abiertas.length ? `No hay una ventana abierta que se llame "${window}". Abiertas: ${abiertas.map((v) => v.nombre).join('; ')}.` : 'No hay ninguna ventana de inscripción abierta ahora.');
        }
        const estado = (m: { codigo: string; materia: string; anio: string | null; regimen: string; info: string | null; chk: string | null }) =>
          ({ codigo: m.codigo, materia: m.materia, anio: m.anio, regimen: m.regimen, estado: m.info ?? (m.chk ? 'con clases' : 'no elegible') });
        if (!subjects) {
          const r = await cache.get(`pia:${ventana.nombre}:materias`, TTL.corto, async () => { const page = await pagina(); return leerMaterias(page, await linkDeVentana(page, ventana.nombre)); });
          const { materias, ...resto } = r.value;
          return { actualizado: r.actualizado, ventana: ventana.nombre, ...resto, materias: materias.map(estado) };
        }
        const key = `pia:${ventana.nombre}:${[...subjects].sort().join(',')}:${shift ?? ''}:${(days ?? []).join('')}`;
        const r = await cache.get(key, TTL.corto, async () => { const page = await pagina(); return buscarClases(page, await linkDeVentana(page, ventana.nombre), { materias: subjects, turno: shift, dias: days }); });
        const { clases, materias, ...resto } = r.value;
        return {
          actualizado: r.actualizado,
          ventana: ventana.nombre,
          ...resto,
          materias: materias.map(estado),
          clases: clases.map(({ claseId: _id, btnAlta: _b, ...c }) => c),
        };
      }),
  );

  server.registerTool(
    'pia_prepare_enrollment',
    {
      title: 'Enrollment summary (nothing is sent)',
      description:
        'Read-only. kind "class": checks an open subject window and returns the exact summary for that class (code + class number from webcampus_class_offering / the planner). kind "exam": checks the previos window is open, that the student can sit it (transcript + prerequisites) and returns the exam dates from the official schedule. Both say what happens on Finalizar (charges, seat, whether it can be withdrawn). Show the summary verbatim. Nothing is enrolled; to continue, uade_open_enrollment_site.',
      inputSchema: {
        kind: z.enum(['class', 'exam']),
        subject: z.string().regex(/^[A-Z]?\d+(\.\d+)+$/),
        classNumber: z.string().regex(/^\d+$/).optional().describe('required for kind "class"'),
      },
      annotations: READ_ONLY,
    },
    ({ kind, subject, classNumber }) =>
      run(granted, 'pia.leer', async () => {
        if (kind === 'exam') return resumenPrevio(fuentesPrevio, subject);
        if (!classNumber) throw new Error('Para una materia hace falta el número de clase (classNumber).');
        return resumenClase(fuentesClase, subject, classNumber);
      }),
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
        await abrir();
        return 'Se abrió la ventana de Inscripciones con tu sesión. Elegí la ventana (materias o exámenes previos) → ¡INSCRIBITE!, buscá la materia, agregá la clase o el examen al carrito, confirmá, aceptá términos y condiciones y revisá la última pantalla (arancel y vencimiento) antes de apretar Finalizar.';
      }),
  );

  // La confirmación la da la persona en un diálogo del cliente (elicitation): el modelo no puede
  // contestarlo. Sin esa capacidad del cliente, la tool no abre nada.
  const confirmar = async (resumen: string): Promise<boolean> => {
    const r = await server.server.elicitInput({
      message: `${resumen}\n\n¿Confirmás?`,
      requestedSchema: {
        type: 'object',
        properties: { confirmo: { type: 'boolean', title: 'Sí, agregá esta clase al carrito y llevame a la pantalla final', default: false } },
        required: ['confirmo'],
      },
    });
    return r.action === 'accept' && r.content?.confirmo === true;
  };

  server.registerTool(
    'pia_add_to_cart',
    {
      title: 'Add a class or an exam to the PIA cart and stop at the final screen',
      description:
        'Write (needs the pia.carrito permission). In the visible browser window on the student\'s computer, with their session, it walks PIA and, after the student confirms in a dialog that shows exactly what will be added, puts that one item in the cart and continues to the final screen, where it stops and returns what that screen shows. kind "class" (subject + classNumber from webcampus_class_offering / the planner; shift when the window offers more than one): subject window → cart → final screen with cart, fee summary with amounts and due dates, terms. kind "exam" (subject; classNumber only if PIA offers more than one exam class): previos window → cart → "Terminos y Condiciones" screen (text + checkbox, then Continuar leads to "Cálculo de Aranceles" with fee type and payment plan; if PIA skips the terms it returns the fees). It never ticks terms nor presses Continuar or Finalizar: the student does that in the window. Show the pia_prepare_enrollment summary first.',
      inputSchema: {
        kind: z.enum(['class', 'exam']).default('class'),
        subject: z.string().regex(/^[A-Z]?\d+(\.\d+)+$/),
        classNumber: z.string().regex(/^\d+$/).optional().describe('required for kind "class"'),
        window: z.string().max(60).optional().describe('part of the window name'),
        shift: z.string().max(20).optional().describe('kind "class": e.g. MAÑANA, NOCHE, INTENSIVO'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ kind, subject, classNumber, window, shift }) =>
      run(granted, 'pia.carrito', async () => {
        if (!server.server.getClientCapabilities()?.elicitation) {
          throw new ConfirmationError('Tu cliente MCP no soporta confirmaciones (elicitation), así que no se puede agregar nada al carrito. Usá uade_open_enrollment_site y hacelo en la ventana.');
        }
        const tipo = kind === 'exam' ? 'examenes' : 'inscripcion';
        const abiertas = (await ventanas()).filter((v) => v.tipo === tipo && v.abierta && v.link);
        const ventana = window ? abiertas.find((v) => v.nombre.toLowerCase().includes(window.toLowerCase())) : abiertas[0];
        if (!ventana?.link) {
          throw new Error(abiertas.length ? `No hay una ventana abierta que se llame "${window}". Abiertas: ${abiertas.map((v) => v.nombre).join('; ')}.` : `No hay ninguna ventana de inscripción a ${kind === 'exam' ? 'exámenes previos' : 'materias'} abierta ahora.`);
        }
        const pantalla = 'Nada se envió: la persona revisa la pantalla final en la ventana y aprieta Finalizar si está de acuerdo (o Cancelar / Volver, o borra del carrito).';
        if (kind === 'exam') {
          const resumen = await resumenPrevio(fuentesPrevio, subject);
          const page = await pagina();
          const r = await llevarAFinalExamen(page, await linkDeVentana(page, ventana.nombre), { codigo: subject, clase: classNumber }, (detalle) => confirmar(`${resumen}\n\n${detalle}`));
          return r.pantalla === 'terminos'
            ? { ventana: ventana.nombre, pantalla: 'La ventana quedó en "Terminos y Condiciones" de PIA (Paso 3). Nada se envió: la persona lee las condiciones, marca la tilde y aprieta Continuar si está de acuerdo; después viene "Cálculo de Aranceles" con Finalizar (o Cancelar).', avisoDePia: r.avisoPia, examen: r.clase, terminos: r.terminos }
            : { ventana: ventana.nombre, pantalla: `La ventana quedó en "Cálculo de Aranceles" de PIA. ${pantalla}`, avisoDePia: r.avisoPia, examen: r.clase, aranceles: r.aranceles };
        }
        if (!classNumber) throw new Error('Para una materia hace falta el número de clase (classNumber).');
        // Valida contra la oferta que la clase existe y arma el mismo resumen que pia_prepare_enrollment.
        const resumen = await resumenClase(fuentesClase, subject, classNumber);
        const page = await pagina();
        const { form: _form, ...final } = await llevarAFinalizar(page, await linkDeVentana(page, ventana.nombre), { codigo: subject, clase: classNumber, turno: shift }, (detalle) => confirmar(`${resumen}\n\n${detalle}`));
        return {
          ventana: ventana.nombre,
          pantalla: `La ventana quedó en la pantalla final de PIA (carrito, Resumen Arancelario y términos). ${pantalla}`,
          carrito: final.pendientes.map(({ btnBorrar: _b, ...p }) => p),
          resumenArancelario: final.aranceles,
          terminosYCondiciones: final.terminos,
        };
      }),
  );

}
