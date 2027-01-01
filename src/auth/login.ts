// Inicio de sesión en UADE con un navegador propio del MCP. La contraseña y el MFA los escribe la
// persona en la página de Microsoft; este código nunca los ve. Se quedan en el llavero solo las
// cookies de sesión de WebCampus, Inscripciones y SharePoint.
//
// El navegador usa un perfil persistente (<config>/browser-profile) para recordar la sesión de
// Microsoft ("¿Mantener la sesión iniciada?" → Sí). Con eso, cuando WebCampus vence (cada ~3 h)
// el MCP vuelve a entrar solo, sin ventana y sin pedir nada: abre el perfil en modo oculto, Microsoft
// lo reconoce y WebCampus entrega cookies nuevas. Si Microsoft pide algo (clave, MFA), se avisa y
// hace falta la ventana. `logout` borra el perfil.
import { existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { findBrowser, NavegadorCerrado, seCerroSolo } from '../net/browser.js';
import { marcarVentanaDeLogin, olvidarRenovacionFallida, recordarRenovacionFallida } from '../net/session.js';
import { INSCRIPCIONES, INSCRIPCIONES_ACCOUNT } from '../sources/inscripciones/index.js';
import { SHAREPOINT, SHAREPOINT_ACCOUNT } from '../sources/sharepoint/index.js';
import { SESSION_ACCOUNT, WEBCAMPUS } from '../sources/webcampus/client.js';
import { configDir } from './permissions.js';
import { loadSession, saveSession, sesionActual } from './store.js';

const INTERACTIVO_MS = 10 * 60 * 1000;

// Playwright arranca Chromium con un llavero de mentira (--use-mock-keychain / --password-store=basic):
// las cookies del perfil quedan cifradas con una clave fija que cualquier programa conoce. Sin esos
// flags, el navegador usa el llavero del sistema ("Chrome Safe Storage" en macOS), como cuando lo
// abrís vos. Las cookies de UADE (WebCampus, Inscripciones, SharePoint) ya iban al llavero; esto cubre
// la sesión persistente de Microsoft que vive en el perfil.
export const SIN_LLAVERO_FALSO = ['--use-mock-keychain', '--password-store=basic'];
// Flags comunes a todos los lanzamientos. --disable-notifications apaga las notificaciones web (no hacen
// falta para el login ni para leer Teams) y evita que el navegador pida permiso de notificaciones al
// sistema (en macOS, el aviso "… Notifications" que apareció al probar el Chromium propio).
export const ARGS_NAVEGADOR = ['--no-first-run', '--no-default-browser-check', '--disable-notifications'];
const SILENCIOSO_MS = 45 * 1000;

// Cookies de analytics que no hacen falta para la sesión y no guardamos.
const TRACKING = /^(_ga|_gid|_hj|__utm|_fbp|_gcl|ai_user|ai_session)/;

export function browserProfileDir(): string {
  return join(configDir(), 'browser-profile');
}

export function browserProfileExists(): boolean {
  return existsSync(join(browserProfileDir(), 'Default'));
}

export function borrarPerfil(): void {
  rmSync(browserProfileDir(), { recursive: true, force: true });
}

// Cuál es la carpeta del perfil: si un logout la borra y el navegador la vuelve a crear, es otra.
export function idDelPerfil(): string | null {
  const s = statSync(browserProfileDir(), { throwIfNoEntry: false });
  return s ? `${s.ino}/${s.birthtimeMs}` : null;
}

export interface Opciones {
  interactivo: boolean; // true: ventana visible, hasta 10 min; false: oculto, 45 s, sin pedir nada
  log?: (linea: string) => void;
}

export interface Resultado {
  ok: boolean;
  guardadas: string[]; // sitios con sesión guardada
  motivo?: string;
}

export function mensajeVentana(navegador: string): string {
  return [
    `Se va a abrir una ventana de ${navegador} en WebCampus (si no la ves, buscala en el Dock o detrás de otras ventanas).`,
    '  1. Iniciá sesión con tu cuenta de UADE (lo escribís vos, en la página de Microsoft).',
    '  2. Si Microsoft pregunta "¿Quiere mantener la sesión iniciada?", elegí Sí: así el MCP renueva WebCampus solo cuando vence.',
    '  3. Cuando veas tu WebCampus, la ventana se cierra sola.',
    'Qué se guarda: las cookies de sesión de WebCampus, Inscripciones y SharePoint en el llavero, y la sesión de Microsoft en un perfil de navegador propio del MCP (~/.uade-mcp/browser-profile). Nunca tu contraseña.',
  ].join('\n');
}

// El resultado llega cuando la persona termina; `abierta`, apenas se abre la ventana (si no se abre, nunca).
export interface Inicio extends Promise<Resultado> {
  abierta?: Promise<void>;
}

// Un solo intento a la vez: si varias tools vencen juntas, comparten la misma renovación. Con la ventana es
// distinto, porque espera a la persona: una renovación no la espera, y pedir la ventana durante una
// renovación aguarda a que termine (el perfil está en uso) y después la abre.
let enCurso: { inicio: Inicio; interactivo: boolean } | null = null;

export function iniciarSesion(op: Opciones): Inicio {
  if (enCurso?.interactivo && !op.interactivo) return Promise.resolve({ ok: false, guardadas: [], motivo: 'hay un inicio de sesión con ventana en curso: hay que terminar ahí' });
  if (enCurso && enCurso.interactivo === op.interactivo) return enCurso.inicio;
  let avisarAbierta!: () => void;
  const abierta = new Promise<void>((res) => { avisarAbierta = () => { marcarVentanaDeLogin('abierta'); res(); }; }); // solo se llama con ventana
  const antes = enCurso?.inicio.catch(() => {});
  if (op.interactivo) marcarVentanaDeLogin('abriendo');
  const intento = antes ? antes.then(() => correr(op, avisarAbierta)) : correr(op, avisarAbierta);
  const fin = intento.then((r) => {
    if (r.ok) olvidarRenovacionFallida();
    else if (!op.interactivo) recordarRenovacionFallida();
    return r;
  }).finally(() => {
    if (enCurso === este) enCurso = null;
    if (op.interactivo) marcarVentanaDeLogin('cerrada');
  });
  const este = { inicio: Object.assign(fin, { abierta }), interactivo: op.interactivo };
  enCurso = este;
  return este.inicio;
}

// Ventana visible que el MCP dejó abierta para la persona (uade_open_enrollment_site). Mientras
// está abierta, el perfil está en uso: la renovación usa esa misma ventana con una pestaña aparte.
let ventana: BrowserContext | null = null;

// Una pestaña por uso. En la de exámenes y en la de materias queda la pantalla final esperando que la
// persona apriete Finalizar: ningún otro pedido tiene que navegarle encima. Dos pedidos del mismo sitio
// sí comparten pestaña: con dos pantallas finales del mismo carrito, la vieja mostraría de menos.
export type UsoPestana = 'general' | 'examenes' | 'materias';
const pestanas = new Map<UsoPestana, Page>();

// Abre inscripciones.uade.edu.ar en una ventana visible, con la sesión ya iniciada, y la deja
// abierta para que la persona siga. No navega más allá de la lista de ventanas de inscripción.
export async function abrirInscripciones(): Promise<void> {
  await paginaInscripciones();
}

// La misma ventana, devolviendo la pestaña de ese uso: la usa pia_add_to_cart para recorrer PIA hasta la
// pantalla final (src/sources/pia/navegador.ts). Sin un listener, Playwright descarta solo los
// diálogos (confirm/alert) de la página; con uno que no hace nada, el navegador los muestra y los
// contesta la persona, como en cualquier ventana suya.
export async function paginaInscripciones(uso: UsoPestana = 'general'): Promise<Page> {
  let page = pestanas.get(uso);
  if (!ventana) {
    ventana = await chromium.launchPersistentContext(browserProfileDir(), {
      executablePath: findBrowser(),
      headless: false,
      viewport: null,
      ignoreDefaultArgs: SIN_LLAVERO_FALSO,
      args: [...ARGS_NAVEGADOR, '--start-maximized'],
    });
    ventana.on('close', () => { ventana = null; pestanas.clear(); });
    ventana.on('page', (p) => p.on('dialog', () => {}));
    for (const p of ventana.pages()) p.on('dialog', () => {});
    // El navegador reabre las pestañas de la vez anterior, y puede haber pantallas finales viejas: queda una sola.
    const [primera, ...viejas] = ventana.pages();
    await Promise.all(viejas.map((p) => p.close().catch(() => {})));
    page = primera;
  }
  if (!page || page.isClosed()) page = await ventana.newPage();
  pestanas.set(uso, page);
  await page.goto(`${INSCRIPCIONES}/`);
  if (/^\/account\/login/i.test(new URL(page.url()).pathname)) {
    await page.getByRole('button', { name: /iniciar sesi/i }).or(page.getByRole('link', { name: /iniciar sesi/i })).first().click({ timeout: 10_000 }).catch(() => {});
    await page.waitForURL((u) => u.origin === INSCRIPCIONES && !/^\/account\//i.test(u.pathname), { timeout: 60_000 }).catch(() => {});
  }
  await page.bringToFront().catch(() => {});
  return page;
}

async function correr(op: Opciones, avisarAbierta: () => void): Promise<Resultado> {
  const log = op.log ?? (() => {});
  if (!op.interactivo && !browserProfileExists()) return { ok: false, guardadas: [], motivo: 'todavía no iniciaste sesión nunca' };
  // Chrome/Edge/Brave instalado o el Chromium propio del MCP; sin ninguno, NavegadorFaltante dice cómo descargarlo.
  const executablePath = findBrowser();
  const guardadas: string[] = [];
  // Lo que cambie otro programa mientras esto corre vale más que lo que falta guardar acá. Un logout corta
  // siempre. Una sesión nueva también, salvo que la persona la esté por reemplazar iniciando sesión en la ventana.
  let perfil = idDelPerfil();
  const habia = loadSession(SESSION_ACCOUNT) !== null;
  let sesion = sesionActual(SESSION_ACCOUNT);
  const cortar = (): Resultado | null => {
    const hay = loadSession(SESSION_ACCOUNT) !== null;
    if (idDelPerfil() !== perfil || (!hay && (habia || guardadas.length > 0))) return { ok: false, guardadas: [], motivo: 'se cerró la sesión (logout) mientras se guardaba' };
    if (sesionActual(SESSION_ACCOUNT) !== sesion && (!op.interactivo || guardadas.length > 0)) return { ok: true, guardadas, motivo: 'otro programa ya guardó una sesión nueva' };
    return null;
  };
  let propia = true;
  // El tope de WebCampus es uno solo, aunque haya que abrir el navegador de nuevo: la segunda vez queda el resto.
  const empezo = Date.now();
  let hasta: number | undefined;
  const resto = (max: number) => (hasta === undefined ? max : Math.max(1, Math.min(max, hasta - Date.now())));
  // La ventana que cierra la persona no se vuelve a abrir.
  const hayQueReabrir = (err: unknown) => propia && !op.interactivo && seCerroSolo(err);
  // Entra a los sitios que falten: si hubo que abrir el navegador de nuevo, sigue desde donde quedó.
  const recorrer = async (): Promise<Resultado> => {
    propia = !ventana;
    const ctx: BrowserContext = ventana ?? (await chromium.launchPersistentContext(browserProfileDir(), {
      executablePath,
      headless: !op.interactivo,
      ignoreDefaultArgs: SIN_LLAVERO_FALSO,
      args: ARGS_NAVEGADOR,
    }));
    perfil ??= idDelPerfil(); // la primera vez, la carpeta la crea el navegador
    const page = propia ? (ctx.pages()[0] ?? (await ctx.newPage())) : await ctx.newPage();
    if (op.interactivo) avisarAbierta();
    try {
      if (!guardadas.includes('WebCampus')) {
        await page.goto(`${WEBCAMPUS}/Login.aspx`, { timeout: resto(30_000) });
        if (op.interactivo) await page.bringToFront().catch(() => {});
        // El botón "Entrar" solo redirige al login de Microsoft; no manda credenciales.
        await page.click('#ctl00_ContentPlaceHolderMain_btnEntrar', { timeout: resto(10_000) }).catch(() => {});
        try {
          const tope = op.interactivo ? INTERACTIVO_MS : SILENCIOSO_MS;
          hasta ??= Date.now() + tope;
          await page.waitForURL((u) => u.origin === WEBCAMPUS && /\/homewc\.aspx$/i.test(u.pathname), { timeout: resto(tope) });
        } catch (err) {
          if (hayQueReabrir(err)) throw err;
          return {
            ok: false,
            guardadas,
            motivo: op.interactivo
              ? 'pasaron 10 minutos sin que termine el login; no se guardó nada'
              : 'Microsoft pidió iniciar sesión de nuevo (clave o MFA): hace falta la ventana',
          };
        }
        const cookies = (await ctx.cookies(WEBCAMPUS)).filter((c) => !TRACKING.test(c.name));
        if (!cookies.some((c) => c.name === '.ASPXAUTH' || c.name === 'sessionuade')) return { ok: false, guardadas, motivo: 'WebCampus no entregó la cookie de sesión' };
        const corte = cortar();
        if (corte) return corte;
        sesion = saveSession(SESSION_ACCOUNT, cookies.map((c) => `${c.name}=${c.value}`).join('; '));
        guardadas.push('WebCampus');
        log(`Sesión de WebCampus guardada (${cookies.length} cookies: ${cookies.map((c) => c.name).join(', ')}).`);
      }

      if (!guardadas.includes('Inscripciones')) {
        // Inscripciones y SharePoint usan el mismo login de Microsoft: con la sesión abierta entran solos.
        await page.goto(`${INSCRIPCIONES}/`).catch(() => {});
        // Inscripciones muestra su propia portada con "Iniciar sesión": ese botón solo manda a Microsoft,
        // que ya reconoce la sesión y vuelve solo.
        if (/^\/account\/login/i.test(new URL(page.url()).pathname)) {
          await page.getByRole('button', { name: /iniciar sesi/i }).or(page.getByRole('link', { name: /iniciar sesi/i })).first().click({ timeout: 10_000 }).catch(() => {});
        }
        try {
          await page.waitForURL((u) => u.origin === INSCRIPCIONES && !/^\/account\//i.test(u.pathname), { timeout: 60_000 });
          await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
          const ins = (await ctx.cookies(INSCRIPCIONES)).filter((c) => !TRACKING.test(c.name));
          const corte = cortar();
          if (corte) return corte;
          if (ins.length) {
            saveSession(INSCRIPCIONES_ACCOUNT, ins.map((c) => `${c.name}=${c.value}`).join('; '));
            guardadas.push('Inscripciones');
            log(`Sesión de Inscripciones guardada (${ins.map((c) => c.name).join(', ')}).`);
          }
        } catch (err) {
          if (hayQueReabrir(err)) throw err;
          log('No se pudo abrir Inscripciones (WebCampus quedó guardado igual).');
        }
      }
      await page.goto(`${SHAREPOINT}/`).catch(() => {});
      try {
        await page.waitForURL((u) => u.origin === SHAREPOINT, { timeout: 60_000 });
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
        const sp = (await ctx.cookies(SHAREPOINT)).filter((c) => /^(FedAuth|rtFa)$/.test(c.name));
        const corte = cortar();
        if (corte) return corte;
        if (sp.length) {
          saveSession(SHAREPOINT_ACCOUNT, sp.map((c) => `${c.name}=${c.value}`).join('; '));
          guardadas.push('SharePoint');
          log(`Sesión de SharePoint guardada (${sp.map((c) => c.name).join(', ')}).`);
        } else log('SharePoint no dejó sesión: el PDF de aranceles no va a estar disponible.');
      } catch (err) {
        if (hayQueReabrir(err)) throw err;
        log('No se pudo abrir SharePoint (lo demás quedó guardado igual).');
      }
      return cortar() ?? { ok: true, guardadas };
    } finally {
      if (propia) await ctx.close().catch(() => {});
      else await page.close().catch(() => {});
    }
  };
  for (let vez = 1; ; vez++) {
    try {
      return await recorrer();
    } catch (err) {
      if (!hayQueReabrir(err)) throw err;
      const corte = cortar(); // con un logout en el medio, abrirlo volvería a crear el perfil
      if (corte) return corte;
      if (vez === 2) {
        const motivo = new NavegadorCerrado().message;
        log(motivo);
        return { ok: guardadas.length > 0, guardadas, motivo };
      }
      hasta ??= empezo + SILENCIOSO_MS; // se cerró en la primera carga, antes de empezar a contar
      log('El navegador se cerró solo: se abre de nuevo una vez.');
    }
  }
}
