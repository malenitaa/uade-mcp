// Reporte de errores al proyecto, SOLO si la persona prendió el permiso `reportes.errores`.
// Qué se manda: versión del MCP, nombre de la tool, tipo de error, qué página de UADE cambió (si
// aplica), sistema operativo y versión de Node. Solo de los errores técnicos (TypeError, fetch,
// librerías) va además un detalle corto con mails, números largos, rutas y textos entre comillas
// tapados; de un ErrorDeUso (mensajes que nombran materias, archivos, carreras) no va el mensaje.
// Qué NO se manda nunca: la pregunta, datos de la persona, contenido de páginas, cookies.
// Se manda a https://planuade.ar/api/mcp-error (único path permitido en ese host), a lo sumo una
// vez por día por cada error, y si falla no molesta: el reporte es lo menos importante.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configDir, type Permission } from '../auth/permissions.js';
import { ConfirmationError } from '../auth/confirm.js';
import { ErrorDeUso } from '../error-de-uso.js';
import { PermissionError } from '../auth/permissions.js';
import { safeFetch } from '../net/http.js';
import { PolicyError } from '../net/policy.js';
import { SessionExpiredError } from '../net/session.js';
import { PageChangedError } from '../sources/webcampus/parse.js';
import { toolActual } from './contexto.js';

export const REPORT_URL = 'https://planuade.ar/api/mcp-error';
export const VERSION = '0.10.0';

export interface Reporte {
  version: string;
  tool: string;
  tipo: string;
  pagina: string | null;
  detalle: string;
  os: string;
  node: string;
}

// Errores esperables que no son bugs del MCP ni cambios de UADE: no se reportan.
const ESPERADOS = [SessionExpiredError, PermissionError, PolicyError, ConfirmationError];

// De toda URL que aparezca en un mensaje de error se quita lo que va después de ? o #: ahí viajan
// firmas y tokens (el link firmado de PIA, por ejemplo, cuando Playwright nombra la página que no
// abrió). También de los links relativos a una página .aspx: Playwright cita el elemento que no pudo
// clickear con sus atributos, y en PIA el href y el action llevan la firma sin el host.
export function sinQuery(s: string): string {
  return s.replace(/(https?:\/\/[^\s"'<>?#]+|[^\s"'<>?#=]{1,200}\.aspx)[?#][^\s"'<>]*/gi, '$1');
}

// Tapa lo que podría identificar a alguien: mails, números largos (legajo, ids), rutas con usuario,
// lo que va entre comillas (nombres de archivos, materias o carreras citados en un mensaje) y la
// query de las URLs.
export function tapar(s: string): string {
  return sinQuery(s)
    .replace(/"[^"]*"|“[^”]*”/g, '"…"')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<mail>')
    .replace(/\d{5,}/g, '<n>')
    .replace(/\/Users\/[^/\s]+|C:\\Users\\[^\\\s]+|\/home\/[^/\s]+/g, '<home>')
    .slice(0, 200);
}

// Errores técnicos: de los que vale la pena saber el mensaje (un bug del MCP, una respuesta rara de
// UADE, una librería). Un ErrorDeUso lleva datos del estudiante en el mensaje, y un SyntaxError puede citar
// lo que se estaba leyendo: de ellos va solo el tipo.
export function esTecnico(err: Error): boolean {
  return !(err instanceof ErrorDeUso) && !(err instanceof PageChangedError) && !(err instanceof SyntaxError);
}

export function armarReporte(err: Error, tool: string): Reporte {
  const pagina = err instanceof PageChangedError ? err.pagina : null;
  return {
    version: VERSION,
    tool,
    tipo: err.name || 'Error',
    pagina,
    // De un cambio de página alcanza con saber cuál; de un error de uso, el tipo; del resto, el mensaje tapado.
    detalle: esTecnico(err) ? tapar(err.message) : '',
    os: process.platform,
    node: process.version,
  };
}

// La clave de "ya se mandó hoy" no lleva el detalle: en disco tampoco quedan mensajes.
const clave = (r: Reporte) => `${r.tool}|${r.tipo}|${r.pagina ?? ''}`;

function yaReportadoHoy(r: Reporte, dir: string): boolean {
  const archivo = join(dir, 'reportes.json');
  let d: Record<string, string> = {};
  try {
    const leido: unknown = JSON.parse(readFileSync(archivo, 'utf8'));
    if (leido && typeof leido === 'object' && !Array.isArray(leido)) d = leido as Record<string, string>; // dañado: como la primera vez
  } catch { /* primera vez */ }
  const hoy = new Date().toISOString().slice(0, 10);
  if (d[clave(r)] === hoy) return true;
  for (const k of Object.keys(d)) if (d[k] !== hoy) delete d[k];
  d[clave(r)] = hoy;
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(archivo, JSON.stringify(d), { mode: 0o600 }); } catch { /* sin disco, se reporta igual */ }
  return false;
}

export async function reportarError(
  err: unknown,
  granted: ReadonlySet<Permission>,
  deps: { enviar?: (r: Reporte) => Promise<unknown>; dir?: string; tool?: string } = {},
): Promise<Reporte | null> {
  if (!granted.has('reportes.errores') || !(err instanceof Error)) return null;
  if (ESPERADOS.some((E) => err instanceof E)) return null;
  const r = armarReporte(err, deps.tool ?? toolActual.getStore() ?? 'desconocida');
  if (yaReportadoHoy(r, deps.dir ?? configDir())) return null;
  const enviar = deps.enviar ?? ((rep: Reporte) => safeFetch(REPORT_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rep) }));
  try { await enviar(r); } catch { /* el reporte nunca rompe una respuesta */ }
  return r;
}
