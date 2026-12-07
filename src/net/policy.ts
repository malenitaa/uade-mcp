// Política de red: a qué hosts puede hablar el MCP y qué acciones no hace nunca.
// Se aplica en el cliente HTTP (src/net/http.ts) a cada pedido y a cada redirección,
// así que un bug en una tool no alcanza para saltearla. Ver docs/DISENO.md §4 y §5.

export const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'www.webcampus.uade.edu.ar',
  'inscripciones.uade.edu.ar',
  'inscripcionespia.uade.edu.ar',
  'uadeeduar.sharepoint.com', // SharePoint de UADE (solo lectura): PDF de aranceles, apuntes enlazados desde WebCampus
  'dre.uade.edu.ar', // PDFs públicos de UADE (calendario académico, cronogramas)
  // Sitio oficial (público): se lee siempre sin cookies y solo por GET (tool uade_website). Lo que
  // está en la lista negra (por ejemplo, las páginas de pagos) sigue bloqueado.
  'www.uade.edu.ar',
  'www.dre.uade.edu.ar',
  // Acortador de UADE Comunicación: los banners del home de WebCampus y la guía de Becas enlazan por acá. Solo se sigue
  // la redirección (sin cookies: no es un origen de sesión) hasta un host permitido.
  'comunicacion.short.gy',
  // Solo para el reporte de errores opcional (permiso reportes.errores): un único path, ver DENY_RULES.
  'planuade.ar',
  // Solo para el aviso de versión nueva (src/aviso-version.ts): una única URL (REGISTRO_URL) y un GET pelado (assertPedido).
  'registry.npmjs.org',
  'login.microsoftonline.com',
  'graph.microsoft.com',
]);

// Hosts de los que el MCP descarga su Chromium propio (uade-mcp instalar-navegador / uade_login con
// descargarNavegador), solo en ese paso y solo si la persona lo confirma. Son los servidores de
// Playwright (su CDN y el de Microsoft detrás). No están en ALLOWED_HOSTS: el cliente HTTP del MCP
// (safeFetch) sigue sin poder hablarles; los usa src/net/descargar-navegador.ts para verificar las URLs
// que el instalador de playwright-core dice que va a bajar, antes de bajar nada.
// El único pedido que sale hacia el registro de npm: los metadatos de la última versión publicada.
export const REGISTRO_URL = 'https://registry.npmjs.org/uade-mcp/latest';
const REGISTRO_HOST = new URL(REGISTRO_URL).hostname;

export const HOSTS_DESCARGA_NAVEGADOR: ReadonlySet<string> = new Set(['cdn.playwright.dev', 'playwright.download.prss.microsoft.com']);

interface DenyRule {
  readonly pattern: RegExp;
  readonly motivo: string;
}

// Se compara contra host + path + query, en minúsculas.
export const DENY_RULES: readonly DenyRule[] = [
  { pattern: /contenidodesvincular\.aspx/, motivo: 'desvincularse de una materia o aula' },
  { pattern: /menuitemid=508\b/, motivo: 'alta/baja de débito automático' },
  { pattern: /menuitemid=(56|303|133)\b|datospersonales/, motivo: 'datos personales y trámites' },
  { pattern: /menuitemid=253\b/, motivo: 'buscador de personas (datos de terceros)' },
  { pattern: /recupero\.uade\.edu\.ar|olvidocredencial/, motivo: 'recupero de contraseña' },
  { pattern: /\/home\/logout|lnkcerrarsesion/, motivo: 'cerrar sesión' },
  { pattern: /pago|cupon|mercadopago|pagofacil|rapipago/, motivo: 'pagos' },
  { pattern: /\bbaja|cambioasignaturapack/, motivo: 'bajas o cambios de inscripción' },
  { pattern: /^planuade\.ar\/(?!api\/mcp-error$)/, motivo: 'a planuade.ar solo va el reporte de errores (si lo activaste)' },
];

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyError';
  }
}

export function assertAllowed(rawUrl: string | URL): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new PolicyError('URL inválida');
  }
  if (url.protocol !== 'https:') throw new PolicyError(`solo https (se pidió ${url.protocol})`);
  if (url.username || url.password) throw new PolicyError('URL con credenciales embebidas');
  if (url.port && url.port !== '443') throw new PolicyError('puerto no permitido');

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) throw new PolicyError(`host fuera de la allowlist: ${host}`);
  // Del registro de npm, esa URL letra por letra: ni otra ruta, ni query, ni variantes codificadas.
  if (host === REGISTRO_HOST && url.href !== REGISTRO_URL) {
    throw new PolicyError('bloqueado por política: al registro de npm solo se le pregunta la última versión de uade-mcp');
  }

  // Un "%" mal armado (p. ej. en una Location que devuelve el servidor) haría tirar URIError: se
  // trata como URL inválida, no como excepción suelta.
  let target: string;
  try {
    target = decodeURIComponent(host + url.pathname + url.search).toLowerCase();
  } catch {
    throw new PolicyError('URL inválida (escape mal formado)');
  }
  for (const rule of DENY_RULES) {
    if (rule.pattern.test(target)) throw new PolicyError(`bloqueado por política: ${rule.motivo}`);
  }
  return url;
}

// Al registro de npm solo va un GET pelado: sin cuerpo, sin cookies y sin ninguna cabecera propia.
// Lo llama el cliente HTTP en cada salto, con lo que está por mandar.
export function assertPedido(url: URL, method: string, headers: Headers, body: unknown): void {
  if (url.hostname.toLowerCase() !== REGISTRO_HOST) return;
  if (method !== 'GET' || body != null || [...headers.keys()].length) {
    throw new PolicyError('bloqueado por política: al registro de npm solo va un GET sin cuerpo, cookies ni cabeceras');
  }
}
