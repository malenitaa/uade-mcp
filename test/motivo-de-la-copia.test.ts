// #252: con una copia guardada, "UADE no respondió" va solo si no respondió. Si contestó y lo que falló es
// otra cosa, se dice cuál: esperar a que UADE vuelva no lo arregla.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

const oferta = readFileSync(new URL('./fixtures/webcampus/oferta.html', import.meta.url), 'utf8');
const pagina = (html: string) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
let webcampus: (u: URL) => Response | undefined; // lo que no contesta sale de las fixtures
let s: Simulada;
beforeEach(async () => {
  // Antes de levantar el servidor: la copia local toma el reloj al crearse.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-10-01T10:00:00Z') });
  webcampus = () => undefined;
  s = await levantar((u) => (u.origin === WC ? webcampus(u) : undefined));
});
afterEach(async () => { vi.useRealTimers(); await s.cerrar(); vi.resetModules(); });

// Se lee bien una vez; cuatro días después la copia venció y WebCampus contesta `despues`.
async function conCopia(tool: string, args: Record<string, unknown>, despues: () => Response) {
  const antes = await s.llamar(tool, args);
  expect(antes.isError).toBe(false);
  webcampus = despues;
  vi.setSystemTime(new Date('2030-10-05T10:00:00Z'));
  const r = await s.llamar(tool, args);
  return { ...r, motivo: /\(copia guardada, no se pudo actualizar: (.*)\)$/.exec(r.data.actualizado)?.[1] };
}

describe('UADE contestó', () => {
  it('una materia que ya no está en la programación: se dice eso junto a las clases guardadas', async () => {
    const sinLaMateria = oferta.replace('<option value="9.9.101">MATERIA OFERTA UNO (9.9.101)</option>', '');
    expect(sinLaMateria).not.toBe(oferta);
    const r = await conCopia('webcampus_class_offering', { subject: '9.9.101' }, () => pagina(sinLaMateria));
    expect(r.data.clases).not.toHaveLength(0);
    expect(r.motivo).toBe('La materia 9.9.101 no está en la programación de tu carrera para este cuatrimestre');
    expect(r.textos).toHaveLength(1);
  });

  it('una respuesta que pasa el tope de tamaño', async () => {
    const r = await conCopia('webcampus_terms', {}, () => new Response('x', { headers: { 'content-length': String(50 * 1024 * 1024) } }));
    expect(r.motivo).toBe('la respuesta es más grande de lo que el MCP puede leer');
  });

  it('un error de los que no son una caída va con su número', async () => {
    expect((await conCopia('webcampus_terms', {}, () => new Response('x', { status: 404 }))).motivo).toBe('UADE contestó con un error (404)');
  });
});

it('un cuatrimestre que ya no está en el menú: se dice eso', async () => {
  const menu = (ids: string[]) => pagina(ids.map((p) => `<a href="/Principal.aspx?Periodo=${p}">Período ${p}</a>`).join(''));
  const con = (ids: string[]) => (u: URL) => (u.pathname === '/HomeWC.aspx' ? menu(ids) : undefined);
  webcampus = con(['2003', '2002']);
  const r = await conCopia('webcampus_current_courses', { term: '2002' }, con(['2003']) as () => Response);
  expect(r.motivo).toBe('ese período ya no está en el menú de WebCampus');
});

describe('UADE no contestó', () => {
  it.each<[string, () => Response]>([
    ['503', () => new Response('x', { status: 503 })],
    ['sin red', () => { throw new TypeError('fetch failed', { cause: new Error('ENOTFOUND') }); }],
    ['demora', () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }],
  ])('%s', async (_, falla) => {
    expect((await conCopia('webcampus_terms', {}, falla)).motivo).toBe('UADE no respondió');
  });
});

describe('lo que no pasa por el cliente de WebCampus', () => {
  async function motivo(err: Error) {
    const { Cache } = await import('../src/cache/cache.js');
    const c = new Cache(undefined, undefined, true, () => Date.now());
    await c.get('k', 1, async () => 'viejo');
    vi.setSystemTime(Date.now() + 1000);
    return /actualizar: (.*)\)$/.exec((await c.get('k', 1, async () => { throw err; })).actualizado)?.[1];
  }

  it('Teams: la sesión vencida y los cortes del navegador se reconocen', async () => {
    const { TeamsLoginError } = await import('../src/sources/teams/index.js');
    expect(await motivo(new TeamsLoginError())).toBe('sesión vencida');
    expect(await motivo(new Error('page.goto: net::ERR_INTERNET_DISCONNECTED at https://teams.microsoft.com/v2/'))).toBe('UADE no respondió');
    expect(await motivo(Object.assign(new Error('page.goto: Timeout 60000ms exceeded.'), { name: 'TimeoutError' }))).toBe('UADE no respondió');
  });

  it('un error de PIA se nombra, sin el texto que mandó PIA ni confundirlo con una caída', async () => {
    const { htmlDe } = await import('../src/sources/pia/parse.js');
    const dePia = (texto: string) => { try { htmlDe(`${texto.length}|error|500|${texto}|`); } catch (e) { return e as Error; } throw new Error('tenía que fallar'); };
    for (const texto of ['Legajo 900001, persona@ejemplo.invalid', 'La validación respondió 503 campos', 'net::ERR_ALGO']) {
      const err = dePia(texto);
      expect(err.message).toContain(texto); // sin copia, se sigue mostrando
      expect(await motivo(err)).toBe('PIA devolvió un error');
    }
  });

  it('PIA rechaza el acceso: se dice, con el número', async () => {
    const { memoryStore, SessionClient } = await import('../src/net/session.js');
    vi.stubGlobal('fetch', async () => new Response('x', { status: 401 }));
    const pia = new SessionClient({ nombre: 'PIA', origin: 'https://inscripcionespia.uade.edu.ar', esLogin: () => false, sesionPorUrl: true }, memoryStore());
    expect(await motivo(await pia.get('/x').then(() => { throw new Error('tenía que fallar'); }, (e: Error) => e))).toBe('PIA rechazó el acceso (401)');
  });

  it('SharePoint no da un PDF: se dice, sin el comando de la terminal', async () => {
    const { SharePointClient } = await import('../src/sources/sharepoint/index.js');
    vi.stubGlobal('fetch', async () => new Response('<html>otra cosa</html>'));
    const sp = new SharePointClient({ load: () => 'a=1', save: () => {} });
    expect(await motivo(await sp.descargar('/:b:/s/ArchivosAranceles/ficticio').then(() => { throw new Error('tenía que fallar'); }, (e: Error) => e))).toBe('SharePoint no devolvió un PDF');
  });

  it('un error de uso cualquiera no lleva su mensaje al motivo', async () => {
    const { ErrorDeUso } = await import('../src/error-de-uso.js');
    expect(await motivo(new ErrorDeUso('No pude leer "apunte de Persona Ficticia.pdf"'))).toBe('hubo una falla que el MCP no reconoce');
  });

  it('un pedido que la política de red no permite', async () => {
    const { PolicyError } = await import('../src/net/policy.js');
    expect(await motivo(new PolicyError('host fuera de la allowlist: ejemplo.invalid'))).toBe('el MCP no permite ese pedido');
  });

  it('de una falla desconocida no se culpa a UADE ni se muestra el detalle', async () => {
    expect(await motivo(new Error('detalle interno'))).toBe('hubo una falla que el MCP no reconoce');
  });

  it('del mensaje de un error de uso no salen los parámetros de un link', async () => {
    const { ErrorDeUso } = await import('../src/error-de-uso.js');
    expect(await motivo(new ErrorDeUso('Redirige a https://www.uade.edu.ar/x?firma=FICTICIA.'))).not.toContain('FICTICIA');
  });
});
