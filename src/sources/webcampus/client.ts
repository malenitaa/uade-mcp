// Cliente de WebCampus: sesión propia, login en /Login.aspx.
import * as cheerio from 'cheerio';
import { keychainStore, SessionClient, type Page, type SessionStore } from '../../net/session.js';

export { SessionExpiredError, type Page, type SessionStore } from '../../net/session.js';

export const WEBCAMPUS = 'https://www.webcampus.uade.edu.ar';
export const SESSION_ACCOUNT = 'webcampus';

// Con un error suyo, WebCampus contesta 200 y una página que solo dice esto. Se mira lo que se ve, y que
// no haya nada más: una página sana podría traer la frase escondida.
const NO_PROCESADO = 'No fue posible procesar su solicitud';
const SOLO_NO_PROCESADO = new RegExp(`^(${NO_PROCESADO.replaceAll(' ', '')})+$`, 'i');
const NO_SE_VE = 'script, style, noscript, template, [hidden], .d-none';
const ESTILO_OCULTO = /display\s*:\s*none|visibility\s*:\s*hidden/i;
export class NoProcesadoError extends Error {
  constructor() {
    // Lo lee el modelo. Está medido (#278): sin "No repitas" vuelve a pedir lo mismo; sin lo de otra consulta, deja de buscar.
    super(`WebCampus contestó "${NO_PROCESADO}". Es un error de WebCampus, no del MCP. No repitas el pedido ahora: si otra consulta puede responder aunque sea una parte, usala, y contale al estudiante qué faltó. Puede probar más tarde o mirar la página en WebCampus.`);
    this.name = 'NoProcesadoError';
  }
}
function revisar(p: Page): Page {
  if (!/procesar/i.test(p.html)) return p; // casi todas: no hace falta leerla
  const $ = cheerio.load(p.html);
  $(NO_SE_VE).remove();
  $('[style]').filter((_, e) => ESTILO_OCULTO.test($(e).attr('style')!)).remove();
  // Sin espacios ni puntos: entre las palabras puede haber un &nbsp;, un salto de línea o un <br>.
  const texto = (selector: string) => $(selector).text().replace(/[\s.]/g, '');
  if (SOLO_NO_PROCESADO.test(texto('body') || texto('title'))) throw new NoProcesadoError();
  return p;
}

export class WebCampusClient extends SessionClient {
  constructor(store: SessionStore = keychainStore(SESSION_ACCOUNT)) {
    super({ nombre: 'WebCampus', origin: WEBCAMPUS, esLogin: (u) => /\/login\.aspx$/i.test(u.pathname) }, store);
  }

  override async get(path: string, headers?: Record<string, string>): Promise<Page> {
    return revisar(await super.get(path, headers));
  }

  override async postback(path: string, form: Record<string, string>, eventTarget: string): Promise<Page> {
    return revisar(await super.postback(path, form, eventTarget));
  }
}
