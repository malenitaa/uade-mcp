// Cliente de WebCampus: sesión propia, login en /Login.aspx.
import { keychainStore, SessionClient, type Page, type SessionStore } from '../../net/session.js';
import { textoPlano } from './parse.js';

export { SessionExpiredError, type Page, type SessionStore } from '../../net/session.js';

export const WEBCAMPUS = 'https://www.webcampus.uade.edu.ar';
export const SESSION_ACCOUNT = 'webcampus';

// Con un error suyo, WebCampus contesta 200 y una página que solo dice esto. Se mira que no haya nada
// más: una página sana podría traer la frase escondida.
const NO_PROCESADO = 'No fue posible procesar su solicitud';
export class NoProcesadoError extends Error {
  constructor() {
    super(`WebCampus contestó "${NO_PROCESADO}". Es un error de WebCampus, no del MCP: probá de nuevo más tarde o mirá la página en WebCampus.`);
    this.name = 'NoProcesadoError';
  }
}
function revisar(p: Page): Page {
  if (p.html.includes(NO_PROCESADO) && !textoPlano(p.html).replaceAll(NO_PROCESADO, '').replace(/[.\s]/g, '')) throw new NoProcesadoError();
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
