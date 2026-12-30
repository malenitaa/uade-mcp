// planuade_import_transcript: reads the WebCampus transcript and opens Plan UADE with it.
// Nothing is written here: Plan UADE writes to the student's browser only after they accept
// its confirmation dialog, so the read permission is enough.
// With a destination plan it first runs PIA's equivalence simulation (pia.leer) and loads what that plan would recognize.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { paginaInscripciones } from '../auth/login.js';
import { requirePermission, type Permission } from '../auth/permissions.js';
import { openInBrowser } from '../net/open-browser.js';
import { simularEquivalencias, type PedidoSimulacion, type ResultadoSimulacion } from '../sources/pia/equivalencias.js';
import { buildImportLink } from '../sources/planuade/link.js';
import { enOtroPlan } from '../sources/planuade/otro-plan.js';
import { FACULTADES } from '../sources/planuade/planes.js';
import { WebCampus } from '../sources/webcampus/index.js';
import { cache, TTL } from '../cache/cache.js';
import { run } from './common.js';
import { conAvisos, leido } from './ventanas.js';
import { conVentana } from './turno-ventana.js';
import { PLAN } from '../codigos.js';
import { UNTRUSTED_NOTE } from '../untrusted.js';

export function registerPlanUadeTools(
  server: McpServer,
  granted: ReadonlySet<Permission>,
  wc = new WebCampus(),
  open: (url: string) => Promise<void> = openInBrowser,
  simular: (pedido: PedidoSimulacion) => Promise<ResultadoSimulacion> = async (pedido) => simularEquivalencias(await paginaInscripciones(), pedido),
): void {
  server.registerTool(
    'planuade_import_transcript',
    {
      title: 'Load the transcript into Plan UADE',
      description: 'Opens planuade.ar in the browser with the student\'s transcript; the student confirms there. open=false returns the link. To see their progress as if they had switched degree or plan, pass destination or destinationPlan: it runs the pia_equivalence_simulation itself (same window and sign-in; no need to call it before) and loads the destination plan with what UADE would recognize, keeping grades; progress saved for the current degree is not touched. Then tell the student what was left unmarked (sinMarcar, aprobadasQueNoCuentan) and that it is a simulation; lead with avisoDePia if present.',
      inputSchema: {
        plan: z.string().regex(PLAN).optional(),
        faculty: z.enum(FACULTADES).optional().describe('only if asked'),
        destination: z.string().min(2).max(80).optional().describe('destination degree: part of its name or its PIA code'),
        destinationPlan: z.string().regex(PLAN).optional().describe('destination plan code, instead of destination'),
        open: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    ({ plan, faculty, destination, destinationPlan, open: abrir }) =>
      run(granted, 'webcampus.leer', () => conAvisos(async (deCopia) => {
        if (destination || destinationPlan) {
          requirePermission(granted, 'pia.leer');
          // Sin la copia local: la simulación es de este momento y las notas tienen que ser las mismas que ve PIA.
          const propio = await wc.historial(plan);
          const sim = await conVentana(() => simular({ destino: destination, planDestino: destinationPlan, planOrigen: propio.plan }));
          const { materias, posiblesOptativas, faltaAprobarLaDeOrigen, sinEquivalencia, aprobadasQueNoCuentan } = enOtroPlan(propio.materias, sim.anios.flatMap((a) => a.materias));
          const linkCon = (ms: typeof materias) => buildImportLink({ materias: ms, promedio: null, plan: sim.destino.plan.split(' ')[0]! }, faculty);
          const link = linkCon([...materias, ...posiblesOptativas]);
          const abierto = abrir && await open(link.url).then(() => true, () => false);
          const { aprobadas, conNota, finalesPendientes, cursando } = linkCon(materias).resumen; // sin las posibles optativas
          return {
            origen: sim.origen, destino: sim.destino,
            incluye: { aprobadas, conNota, finalesPendientes, cursando },
            sinMarcar: { faltaAprobarLaDeOrigen, sinEquivalencia },
            aprobadasQueNoCuentan,
            ...(abierto
              ? { abierto: 'Se abrió Plan UADE en tu navegador: revisá lo que va a cambiar y tocá Aceptar.' }
              : { abrir: 'Abrí este link en tu navegador (Plan UADE te muestra qué cambia y pide confirmación).', link: link.url }),
            avisoDePia: sim.mensaje, cartelDePia: sim.aviso,
            nota: 'Es una simulación con las equivalencias vigentes hoy, no una resolución; no inicia ningún trámite. Las de aprobadasQueNoCuentan van en el link como posibles optativas y Plan UADE las muestra aparte antes de aceptar; si valen como optativas lo decide UADE.',
            aviso: UNTRUSTED_NOTE,
          };
        }
        const h = leido(deCopia, 'el historial sale', await cache.get(`historial:${plan ?? ''}`, TTL.dia, () => wc.historial(plan)));
        const link = buildImportLink(h, faculty);
        const r = link.resumen;
        let abierto = false;
        if (abrir) abierto = await open(link.url).then(() => true, () => false);
        return [
          `Carrera: ${h.carrera} (plan ${h.plan}) → planuade.ar/${link.facultad}`,
          `Incluye: ${r.aprobadas} aprobadas (${r.conNota} con nota), ${r.finalesPendientes} con final pendiente, ${r.cursando} cursando.`,
          abierto
            ? 'Se abrió Plan UADE en tu navegador: revisá lo que va a cambiar y tocá Aceptar.'
            : `Abrí este link en tu navegador (Plan UADE te muestra qué cambia y pide confirmación): ${link.url}`,
        ].join('\n');
      })),
  );
}
