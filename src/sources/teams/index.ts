// Lee las novedades del canal "General" de un equipo de Teams. Teams web es una app pesada que no
// se puede leer con fetch+cheerio (como WebCampus): necesita un navegador de verdad. Por eso usa un
// perfil propio y aislado (<config>/teams-profile), separado del login normal y creado solo si usás
// Teams. Corre el Teams web real, así que contacta los dominios de Microsoft, igual que si lo abrieras
// vos; no manda nada a nadie más. Es lo más frágil del MCP: si Teams cambia su interfaz, puede dejar
// de leer, y en ese caso avisa en vez de inventar.
import { createInterface } from 'node:readline/promises';
import { chromium, type BrowserContext } from 'playwright-core';
import { findBrowser, NavegadorCerrado, seCerroSolo } from '../../net/browser.js';
import { loginCommand } from '../../net/session.js';
import { ARGS_NAVEGADOR, browserProfileDir, browserProfileExists, idDelPerfil, SIN_LLAVERO_FALSO } from '../../auth/login.js';

// Mismo perfil que el login general: la sesión de Microsoft es una sola para WebCampus, Teams y el resto.
export function teamsProfileDir(): string {
  return browserProfileDir();
}

export function teamsProfileExists(): boolean {
  return browserProfileExists();
}

export class TeamsLoginError extends Error {
  constructor() {
    super(`No hay sesión de Microsoft para Teams, o venció. Llamá la tool uade_login (o en una terminal: ${loginCommand()}) e intentá de nuevo.`);
    this.name = 'TeamsLoginError';
  }
}

export interface PostCanal {
  autor: string | null;
  fecha: string | null;
  texto: string;
}

// Solo el Teams web: con el perfil del MCP (sesión de Microsoft) no se abre ningún otro sitio.
export const TEAMS_HOST = /^teams\.(microsoft\.com|cloud\.microsoft)$/i;

async function abrir(headless: boolean): Promise<BrowserContext> {
  return chromium.launchPersistentContext(teamsProfileDir(), {
    executablePath: findBrowser(),
    headless,
    ignoreDefaultArgs: SIN_LLAVERO_FALSO,
    args: ARGS_NAVEGADOR,
  });
}

// Login interactivo (comando login-teams): abre Teams, la persona inicia sesión, se cierra guardando el perfil.
export async function loginTeams(): Promise<void> {
  console.log('\nSe va a abrir Teams en el navegador. Iniciá sesión con tu cuenta de UADE.');
  console.log('Cuando veas tus equipos, volvé a esta terminal y presioná Enter.\n');
  const ctx = await abrir(false);
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('https://teams.microsoft.com/');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question('');
    rl.close();
    console.log('Listo: sesión de Teams guardada en el perfil del MCP.');
  } finally {
    await ctx.close();
  }
}

// ¿Dos nombres son de la misma persona? Teams escribe "Nombre Apellido" y WebCampus "APELLIDO, NOMBRE
// SEGUNDO": se comparan las palabras sin tildes ni mayúsculas. 'igual': las mismas palabras. 'parte':
// todas las del nombre más corto (dos como mínimo) están en el otro.
function parecido(a: string, b: string): 'igual' | 'parte' | null {
  const palabras = (t: string) => new Set(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1));
  const [x, y] = [palabras(a), palabras(b)];
  const [corto, largo] = x.size <= y.size ? [x, y] : [y, x];
  if (corto.size < 2 || ![...corto].every((w) => largo.has(w))) return null;
  return corto.size === largo.size ? 'igual' : 'parte';
}

// ¿El autor de un mensaje es del equipo docente de la materia (los de Integrantes de WebCampus)? Ante
// la duda, no. Si el nombre también se parece al de alguien del curso que no es docente, solo pasa
// cuando con el docente coincide entero y con esa otra persona no.
export function delEquipoDocente(autor: string | null, docentes: readonly { nombre: string }[], otros: readonly string[] = []): boolean {
  if (!autor) return false;
  const mejor = (nombres: readonly string[]) => nombres.map((n) => parecido(autor, n)).reduce<'igual' | 'parte' | null>((m, p) => (m === 'igual' || p === 'igual' ? 'igual' : m ?? p), null);
  const [conDocente, conOtro] = [mejor(docentes.map((d) => d.nombre)), mejor(otros)];
  if (!conDocente || conOtro === 'igual') return false;
  return conOtro === null || conDocente === 'igual';
}

// Corre dentro de la página de Teams (page.evaluate): no puede usar nada de afuera. Cada texto queda
// a nombre del último autor que aparece ANTES de ese texto dentro del mensaje: si un post sin cuerpo
// trae anidada la respuesta de otra persona, el texto es de quien respondió.
export function leerPosts(): PostCanal[] {
  const limpio = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim();
  const antesDe = (m: Element, sel: string, cuerpo: Element) => Array.from(m.querySelectorAll(sel)).filter((e) => e.compareDocumentPosition(cuerpo) & Node.DOCUMENT_POSITION_FOLLOWING).pop() as HTMLElement | undefined;
  const out: PostCanal[] = [];
  for (const m of Array.from(document.querySelectorAll('[data-tid="channel-pane-message"]'))) {
    const cuerpo = m.querySelector('[data-tid="message-body"]') as HTMLElement | null;
    const texto = limpio(cuerpo?.innerText);
    if (!cuerpo || !texto) continue;
    const nombre = antesDe(m, '[data-tid="message-author-name"]', cuerpo) ?? antesDe(m, '[data-tid="post-message-subheader"]', cuerpo);
    const hora = antesDe(m, 'time', cuerpo);
    out.push({ autor: limpio(nombre?.innerText.split('\n')[0]) || null, fecha: hora ? hora.getAttribute('datetime') ?? (limpio(hora.innerText) || null) : null, texto });
  }
  return out;
}

export class Teams {
  // Novedades del canal General de un equipo, de la más nueva a la más vieja.
  async novedades(teamUrl: string, limite = 10): Promise<PostCanal[]> {
    const u = new URL(teamUrl);
    if (u.protocol !== 'https:' || !TEAMS_HOST.test(u.hostname)) throw new Error('El link no es de Teams.');
    // El link /l/team/... abre una página "launcher" que quiere la app de escritorio. Con /v2/#/l/...
    // se fuerza la versión web (Teams redirige solo a teams.cloud.microsoft).
    const web = teamUrl.replace(/teams\.microsoft\.com\/l\//, 'teams.microsoft.com/v2/#/l/');
    const perfil = idDelPerfil();
    for (let vez = 1; ; vez++) {
      // Cada vez: después de un logout, abrirlo volvería a crear el perfil o leería con la sesión de otra persona.
      if (!teamsProfileExists() || idDelPerfil() !== perfil) throw new TeamsLoginError();
      try {
        return await this.leerCanal(web, limite);
      } catch (err) {
        if (!seCerroSolo(err)) throw err;
        if (vez === 2) throw new NavegadorCerrado();
      }
    }
  }

  private async leerCanal(web: string, limite: number): Promise<PostCanal[]> {
    const ctx = await abrir(true);
    try {
      // Chrome y Brave reabren las pestañas de la corrida anterior ("continuar donde lo dejaste"), así
      // que se acumulaban decenas de Teams abiertos en el perfil y el navegador terminaba cerrando la
      // página. Se trabaja en una pestaña nueva y se cierran las demás; al cerrar queda solo esa.
      const page = await ctx.newPage();
      await Promise.all(ctx.pages().filter((p) => p !== page).map((p) => p.close().catch(() => undefined)));
      await page.goto(web, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      // Espera a que cargue el canal (o detecta que la sesión venció).
      for (let i = 0; i < 10; i++) {
        if (/login\.microsoftonline\.com/.test(page.url())) throw new TeamsLoginError();
        if (await page.locator('[data-tid="channel-pane-message"]').count()) break;
        await page.waitForTimeout(3000);
      }
      if (!(await page.locator('[data-tid="channel-pane-message"]').count())) {
        throw new Error('No encontré mensajes en el canal (puede estar vacío, tardar en cargar, o Teams cambió su interfaz).');
      }

      const posts = await page.evaluate(leerPosts);

      // Más nuevo primero. "dd/mm hh:mm" o ISO; sin año, se asume el actual.
      const clave = (f: string | null): number => {
        if (!f) return 0;
        if (/^\d{4}-\d{2}-\d{2}/.test(f)) return Date.parse(f) || 0; // ISO del atributo datetime
        const m = f.match(/(\d{1,2})\/(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/); // "dd/mm hh:mm" (Teams en es-AR)
        if (!m) return 0;
        return new Date(new Date().getFullYear(), Number(m[2]) - 1, Number(m[1]), Number(m[3] ?? 0), Number(m[4] ?? 0)).getTime();
      };
      posts.sort((a, b) => clave(b.fecha) - clave(a.fecha));
      return posts.slice(0, limite);
    } finally {
      await ctx.close();
    }
  }
}
