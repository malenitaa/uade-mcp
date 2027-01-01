// Cliente con sesión (cookies en el llavero) para un sitio de UADE. Todo pasa por safeFetch
// (allowlist + lista negra). Si la sesión venció no reintenta: pide `uade-mcp login`.
import { loadSession, sesionActual, updateSession } from '../auth/store.js';
import { comando } from '../comando.js';
import { conMotivo } from '../error-de-uso.js';
import { mergeCookies, safeFetch } from './http.js';
import { DENY_RULES, PolicyError } from './policy.js';

// El comando de login tal como lo tiene que escribir la persona en SU compu.
export function loginCommand(entry?: string): string {
  return comando('login', entry);
}

// La ventana donde la persona inicia sesión. Puede tardar hasta 10 minutos: una consulta no la espera,
// contesta que hay que terminar ahí. La marca src/auth/login.ts.
type VentanaDeLogin = 'cerrada' | 'abriendo' | 'abierta';
let ventanaDeLogin: VentanaDeLogin = 'cerrada';
export function marcarVentanaDeLogin(v: VentanaDeLogin): void {
  ventanaDeLogin = v;
}

export class SessionExpiredError extends Error {
  constructor(sitio: string) {
    super(
      ventanaDeLogin === 'abierta' ? `No hay sesión de ${sitio} o venció. La ventana de inicio de sesión está abierta: que la persona termine ahí y después volvé a preguntar.` :
      ventanaDeLogin === 'abriendo' ? `No hay sesión de ${sitio} o venció. Se está abriendo la ventana de inicio de sesión: que la persona termine ahí y después volvé a preguntar. Si no aparece, llamá uade_login, que dice por qué.` :
      `No hay sesión de ${sitio} o venció. Llamá la tool uade_login (abre una ventana donde la persona inicia sesión con su cuenta de UADE; ` +
        `o, en una terminal: ${loginCommand()}).`,
    );
    this.name = 'SessionExpiredError';
  }
}

// El sitio contestó con un código de error. El número va aparte para que quien llama distinga "no
// existe" de una falla sin leer el mensaje.
export class EstadoHttpError extends Error {
  constructor(sitio: string, readonly status: number) {
    super(`${sitio} respondió ${status}`);
  }
}

export interface Page {
  html: string;
  url: URL;
  bytes: Uint8Array;
}

export interface SessionStore {
  load(): string | null;
  save(cookie: string): void;
  sesion?(): number; // cambia si la sesión guardada pasa a ser otra (sin esto, es siempre la misma)
}

export const keychainStore = (account: string): SessionStore => ({
  load: () => loadSession(account)?.cookie ?? null,
  save: (cookie) => updateSession(account, cookie),
  sesion: () => sesionActual(account),
});

export interface SiteConfig {
  nombre: string; // para los mensajes
  origin: string;
  // true si la respuesta es la página de login (sesión vencida)
  esLogin(url: URL): boolean;
  // Sitios sin login propio (PIA): la sesión la crea el servidor en la primera visita a un link
  // firmado que da otro sitio, así que se arranca sin cookies y se guardan las que vengan.
  sesionPorUrl?: boolean;
}

// Cookies solo en memoria (duran lo que el proceso). Para sitios con `sesionPorUrl`.
export const memoryStore = (): SessionStore => {
  let cookie = '';
  return { load: () => cookie, save: (c) => { cookie = c; } };
};

// Renovación automática: si una sesión venció, el servidor puede intentar renovarla (perfil de
// navegador con la sesión de Microsoft, sin ventana) y el pedido se repite una vez. La registra
// src/index.ts; sin registrar, la sesión vencida se informa como siempre.
let renovador: (() => Promise<boolean>) | null = null;
export function setRenovador(fn: (() => Promise<boolean>) | null): void {
  renovador = fn;
}

// Un intento que no alcanzó (Microsoft pide la clave: hace falta la ventana) espera hasta 45 s, y el
// siguiente va a fallar igual. Una pregunta son varios pedidos y a veces varias tools seguidas: durante
// dos minutos los demás informan la sesión vencida sin volver a esperar, y uade_login abre la ventana directamente.
const RECUERDO_MS = 2 * 60 * 1000;
let falloEn: number | null = null;
export function olvidarRenovacionFallida(): void {
  falloEn = null;
}
export function recordarRenovacionFallida(): void {
  falloEn = Date.now();
}
export function renovacionFallidaReciente(): boolean {
  return falloEn !== null && Date.now() - falloEn < RECUERDO_MS;
}

// Para sitios que no avisan la sesión vencida con un redirect (Inscripciones responde 500).
export async function renovarSesion(): Promise<boolean> {
  if (!renovador || ventanaDeLogin !== 'cerrada' || renovacionFallidaReciente()) return false;
  const ok = await renovador().catch(() => false);
  falloEn = ok ? null : Date.now();
  return ok;
}

export class SessionClient {
  private cookie: string | null;

  constructor(
    private readonly site: SiteConfig,
    private readonly store: SessionStore,
  ) {
    this.cookie = store.load();
  }

  get(path: string, headers?: Record<string, string>): Promise<Page> {
    return this.request(path, { method: 'GET', headers });
  }

  // Postback de ASP.NET WebForms: reenvía el estado del formulario y el control que lo dispara.
  async postback(path: string, form: Record<string, string>, eventTarget: string): Promise<Page> {
    // El control que dispara el postback sale del HTML de la página: se chequea con la misma lista
    // negra que las URLs (por ejemplo, el botón de cerrar sesión).
    const t = eventTarget.toLowerCase();
    for (const r of DENY_RULES) if (r.pattern.test(t)) throw new PolicyError(`bloqueado por política: ${r.motivo}`);
    const body = new URLSearchParams({ ...form, __EVENTTARGET: eventTarget, __EVENTARGUMENT: '' });
    return this.request(path, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
  }

  private async request(
    path: string,
    init: { method: 'GET' | 'POST'; body?: URLSearchParams; headers?: Record<string, string> },
    reintento = false,
  ): Promise<Page> {
    try {
      return await this.requestOnce(path, init);
    } catch (err) {
      // Sesión vencida: una renovación automática y un solo reintento (las de PIA no se renuevan así).
      if (err instanceof SessionExpiredError && !reintento && !this.site.sesionPorUrl && (await renovarSesion())) {
        return this.request(path, init, true);
      }
      // La renovación dijo que alcanzó y no alcanzó: se recuerda igual que una fallida.
      // Con la ventana de login en curso no: todavía no se sabe cómo termina.
      if (err instanceof SessionExpiredError && reintento && ventanaDeLogin === 'cerrada') falloEn = Date.now();
      // De nuevo, porque mientras se esperaba la renovación pudo abrirse la ventana y el mensaje es otro.
      throw err instanceof SessionExpiredError ? new SessionExpiredError(this.site.nombre) : err;
    }
  }

  private async requestOnce(
    path: string,
    init: { method: 'GET' | 'POST'; body?: URLSearchParams; headers?: Record<string, string> },
  ): Promise<Page> {
    // El llavero es la fuente de verdad: si la persona volvió a iniciar sesión con el MCP abierto
    // se toma la sesión nueva, y si hizo logout no queda nada en memoria que la resucite.
    // Primero de qué sesión se trata y después sus cookies: si cambia en el medio, al volver no coincide.
    const sesion = this.store.sesion?.();
    this.cookie = this.store.load();
    if (!this.cookie && !this.site.sesionPorUrl) throw new SessionExpiredError(this.site.nombre);
    // Un path como "//otro-host/x" resolvería fuera del sitio y le mandaría estas cookies a otro host.
    const target = new URL(path, this.site.origin);
    if (target.origin !== this.site.origin) throw new PolicyError(`dirección fuera de ${this.site.nombre}`);
    const res = await safeFetch(target, { ...init, cookie: this.cookie ?? '' });

    // Si mientras tanto hubo un logout, entró otra persona o se renovó la sesión, estas cookies son de la
    // anterior: no se guardan. Se suman a las guardadas ahora, que pueden tener las de otro pedido a la vez.
    if (res.setCookies.length) {
      this.cookie = this.store.load();
      const next = mergeCookies(this.cookie ?? '', res.setCookies);
      if (next !== this.cookie && this.store.sesion?.() === sesion) {
        this.cookie = next;
        this.store.save(next);
      }
    }
    // Vencida = terminó en el login (del sitio o de Microsoft) o 401. Terminar en otro sitio
    // permitido (por ejemplo un PDF de dre.uade.edu.ar al que redirige el menú) no es estar vencida.
    const enLoginMicrosoft = res.url.origin === 'https://login.microsoftonline.com';
    if (enLoginMicrosoft || (res.url.origin === this.site.origin && this.site.esLogin(res.url)) || res.status === 401) {
      // Un sitio sin login propio no se arregla con `login`: el link que nos dieron no alcanzó.
      if (this.site.sesionPorUrl) throw conMotivo(new Error(`${this.site.nombre} rechazó el acceso (${res.status}). El link de la ventana de inscripción no alcanzó para entrar.`), `${this.site.nombre} rechazó el acceso (${res.status})`);
      throw new SessionExpiredError(this.site.nombre);
    }
    if (res.status >= 400) throw new EstadoHttpError(this.site.nombre, res.status);
    return { html: res.text(), url: res.url, bytes: res.body };
  }
}
