// uade_login: abre la ventana de inicio de sesión de UADE (la persona escribe su clave ahí; el MCP
// nunca la ve). También el prompt "login", que en Claude Code aparece como /uade:login.
// Si en la compu no hay Chrome, Edge ni Brave, la tool no descarga nada sola: explica qué bajaría y
// pide que el agente le pregunte a la persona; recién con descargarNavegador: true descarga.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { iniciarSesion, mensajeVentana, type Inicio, type Resultado } from '../auth/login.js';
import { COMANDO_INSTALAR, elegirNavegador, type Navegador } from '../net/browser.js';
import { descripcionDescarga, instalarNavegador } from '../net/descargar-navegador.js';
import { renovacionFallidaReciente } from '../net/session.js';
import { sinQuery } from '../report/errores.js';
import type { ToolResult } from './common.js';

// El navegador está arrancando: todavía no se sabe si la ventana se abre.
type Abriendo = { fase: 'abriendo'; abierta: Promise<void>; fin: Promise<Resultado> };

type Estado =
  | { fase: 'nada' }
  | { fase: 'descargando'; desde: number }
  | { fase: 'descarga-fallida'; motivo: string }
  | Abriendo
  | { fase: 'abierta'; desde: number }
  | { fase: 'lista'; resultado: Resultado; cuando: number };

// Lo que se espera a que el navegador arranque. Lo normal son un par de segundos; el tope es para que
// la tool no quede colgada si no contesta.
const ARRANQUE_MS = 10_000;

export interface Dependencias {
  navegador: () => Navegador | null;
  descargar: () => Promise<unknown>;
  descripcion: () => string;
}

const reales: Dependencias = { navegador: () => elegirNavegador(), descargar: () => instalarNavegador(), descripcion: descripcionDescarga };

export function registerLoginTools(server: McpServer, login: (op: { interactivo: boolean }) => Inicio = iniciarSesion, deps: Dependencias = reales): void {
  let estado: Estado = { fase: 'nada' };
  const texto = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], isError });
  const fallo = (err: unknown): Resultado => ({ ok: false, guardadas: [], motivo: (err as Error).message });
  const motivo = (r: Resultado) => sinQuery(r.motivo ?? 'sin más detalle');
  const renovada = (r: Resultado) => texto(`Sesión renovada sin ventana: ${r.guardadas.join(', ') || r.motivo}.${r.guardadas.length && r.motivo ? ` Aviso: ${r.motivo.replace(/\.?$/, '.')}` : ''} Volvé a llamar la tool que había fallado.`);

  // Espera a que la ventana se abra, no a que la persona termine.
  const esperarVentana = async (e: Abriendo, navegador: string, antes = ''): Promise<ToolResult> => {
    let reloj: NodeJS.Timeout | undefined;
    const tope = new Promise<'tarda'>((res) => { reloj = setTimeout(() => res('tarda'), ARRANQUE_MS); });
    const r = await Promise.race([e.abierta.then(() => 'abierta' as const), e.fin, tope]).finally(() => clearTimeout(reloj));
    const pasos = `Decile a la persona, con estas palabras:\n${mensajeVentana(navegador)}\n`;
    if (r === 'abierta') return texto(`${antes}Se abrió la ventana. ${pasos}Cuando avise que terminó, volvé a llamar la tool que había fallado.`);
    if (r === 'tarda') return texto(`${antes}El navegador está tardando en arrancar y todavía no se sabe si la ventana se abre. ${pasos}En unos segundos volvé a llamar uade_login: dice si se abrió o por qué no.`);
    estado = { fase: 'nada' }; // se cuenta ahora: la llamada siguiente vuelve a probar
    if (r.ok) return renovada(r);
    return texto(`${antes}No se pudo abrir la ventana de inicio de sesión: ${motivo(r)}. Contale el motivo a la persona; cuando esté resuelto, volvé a llamar uade_login.`, true);
  };

  server.registerTool(
    'uade_login',
    {
      title: 'Open the UADE sign-in window',
      description:
        'Use this whenever a tool says the session expired. First tries a silent renewal (no window) using the Microsoft session the browser profile remembers; if that is not enough, opens a browser window on the student\'s computer where THEY sign in with their UADE account (the server never sees the password). Returns immediately; the student tells you when they are done, then retry the original tool. Never ask the student for their password. If the computer has no Chrome, Edge or Brave, the tool explains what it would download (a ~190 MB Chromium for the MCP only) and you must ask the student first; only call again with descargarNavegador=true after they say yes.',
      inputSchema: { descargarNavegador: z.boolean().optional().describe('true only after the student explicitly agreed to download the MCP\'s own Chromium (~190 MB download, ~370 MB on disk).') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ descargarNavegador }) => {
      if (estado.fase === 'abierta') {
        return texto(`La ventana de inicio de sesión ya está abierta desde hace ${Math.round((Date.now() - estado.desde) / 1000)} s. Pedile a la persona que termine de iniciar sesión ahí y vuelva a intentar.`);
      }
      if (estado.fase === 'lista' && !estado.resultado.ok) {
        const r = estado.resultado;
        estado = { fase: 'nada' };
        return texto(`El inicio de sesión con ventana no se completó: ${motivo(r)}. Contale el motivo a la persona; para volver a intentarlo, llamá uade_login de nuevo.`, true);
      }
      if (estado.fase === 'descargando') {
        return texto(`El navegador propio del MCP se sigue descargando (empezó hace ${Math.round((Date.now() - estado.desde) / 1000)} s; son unos minutos según la conexión). Esperá un minuto y volvé a llamar uade_login.`);
      }
      if (estado.fase === 'descarga-fallida') {
        const motivo = estado.motivo;
        estado = { fase: 'nada' };
        return texto(`La descarga del navegador falló: ${motivo}. Se puede volver a intentar con uade_login (descargarNavegador: true) o en una terminal con ${COMANDO_INSTALAR}.`, true);
      }

      let navegador: Navegador | null;
      try {
        navegador = deps.navegador();
      } catch (err) {
        return texto((err as Error).message, true);
      }
      if (!navegador) {
        if (!descargarNavegador) {
          return texto([
            'En esta compu no hay Chrome, Edge ni Brave, y el MCP necesita un navegador Chromium para la ventana de inicio de sesión (Safari no sirve: no se puede automatizar).',
            'Preguntale a la persona si quiere que el MCP descargue uno propio, explicándole esto:',
            deps.descripcion(),
            `Si dice que sí, volvé a llamar uade_login con descargarNavegador: true. Si prefiere, puede instalar Chrome, Edge o Brave, o correr en una terminal: ${COMANDO_INSTALAR}.`,
          ].join('\n'));
        }
        estado = { fase: 'descargando', desde: Date.now() };
        deps.descargar().then(
          () => { estado = { fase: 'nada' }; },
          (err: Error) => { estado = { fase: 'descarga-fallida', motivo: err.message }; },
        );
        return texto('Empezó la descarga del navegador propio del MCP (unos minutos, según la conexión). Avisale a la persona y, en un minuto o dos, volvé a llamar uade_login: cuando termine, sigue con el inicio de sesión.');
      }

      if (estado.fase === 'abriendo') return esperarVentana(estado, navegador.nombre);

      // Si un intento sin ventana acaba de fallar, otro va a fallar igual y suma hasta 45 s de espera.
      let antes = 'No se pudo renovar sola hace un momento. ';
      if (!renovacionFallidaReciente()) {
        let silenciosa: Resultado;
        try {
          silenciosa = await login({ interactivo: false });
        } catch (err) {
          return texto(`No se pudo renovar la sesión: ${motivo(fallo(err))}`, true);
        }
        if (silenciosa.ok) {
          estado = { fase: 'lista', resultado: silenciosa, cuando: Date.now() };
          return renovada(silenciosa);
        }
        antes = silenciosa.motivo ? `No se pudo renovar sola (${sinQuery(silenciosa.motivo)}). ` : '';
      }
      const inicio = login({ interactivo: true });
      const abriendo: Abriendo = { fase: 'abriendo', abierta: inicio.abierta ?? Promise.resolve(), fin: inicio.catch(fallo) };
      estado = abriendo;
      void abriendo.abierta.then(() => { if (estado === abriendo) estado = { fase: 'abierta', desde: Date.now() }; });
      void abriendo.fin.then((r) => { estado = { fase: 'lista', resultado: r, cuando: Date.now() }; });
      return esperarVentana(abriendo, navegador.nombre, antes);
    },
  );

  server.registerPrompt(
    'login',
    { title: 'Iniciar sesión en UADE', description: 'Abre la ventana para iniciar sesión en WebCampus con tu cuenta de UADE.' },
    () => ({ messages: [{ role: 'user', content: { type: 'text', text: 'Iniciá sesión en UADE: llamá la tool uade_login y decime qué tengo que hacer. Cuando te diga que terminé, confirmame que la sesión quedó bien con webcampus_terms.' } }] }),
  );
}
