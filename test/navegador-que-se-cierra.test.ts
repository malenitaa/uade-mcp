// Brave sin ventana se apaga solo a los 30 segundos (#275): se abre de nuevo una vez y se sigue.
// Carpeta de datos temporal, llavero en memoria y navegador de mentira: nada real se toca.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elegirNavegador } from '../src/net/browser.js';

const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-se-cierra-'));
  process.env.UADE_MCP_HOME = home;
  return { home, llavero: new Map<string, string>(), abrir: null as null | (() => unknown) };
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    k: string;
    constructor(s: string, c: string) { this.k = `${s}/${c}`; }
    getPassword() { return amb.llavero.get(this.k) ?? null; }
    setPassword(v: string) { amb.llavero.set(this.k, v); }
    deletePassword() { return amb.llavero.delete(this.k); }
  },
}));
vi.mock('playwright-core', async (original) => ({ ...(await original<object>()), chromium: { launchPersistentContext: async () => amb.abrir!() } }));

const instalado = elegirNavegador(); // antes de que los tests pongan uno de mentira
const perfil = join(amb.home, 'browser-profile');
const CERRADO = 'Target page, context or browser has been closed';
const NO_ARRANCA = `browserType.launchPersistentContext: ${CERRADO}\nperfil en uso`;
const CAUSA = /el navegador se cerró solo dos veces/i;

beforeEach(() => { process.env.UADE_MCP_BROWSER = process.execPath; mkdirSync(join(perfil, 'Default'), { recursive: true }); amb.llavero.clear(); });
afterEach(() => { vi.useRealTimers(); vi.resetModules(); });

// Cada apertura recibe en qué sitio se cierra (null: no se cierra). Devuelve los sitios visitados por apertura.
function navegador(cierres: (string | null)[], alCerrar = () => {}, tarda = 0) {
  const visitas: string[][] = [];
  amb.abrir = () => {
    const seCierraEn = cierres[visitas.length] ?? null;
    const visto: string[] = [];
    visitas.push(visto);
    let url = 'about:blank';
    let cerrado = false;
    const vivo = () => { if (cerrado) throw new Error(`page.waitForURL: ${CERRADO}`); };
    const page = {
      goto: async (u: string) => { vivo(); url = u.endsWith('/Login.aspx') ? u.replace('Login', 'HomeWC') : u; visto.push(new URL(u).host.split('.')[0]!); },
      url: () => url, click: async () => { vivo(); }, bringToFront: async () => {}, close: async () => {},
      waitForLoadState: async () => { vivo(); },
      waitForURL: async (ok: (u: URL) => boolean) => {
        if (visto.at(-1) === seCierraEn) { if (tarda) vi.setSystemTime(Date.now() + tarda); cerrado = true; alCerrar(); }
        vivo();
        if (!ok(new URL(url))) throw new Error('no llegó');
      },
    };
    return { pages: () => [page], cookies: async () => { vivo(); return [{ name: '.ASPXAUTH', value: 'nueva' }, { name: 'rtFa', value: 'nueva' }]; }, close: async () => {} };
  };
  return visitas;
}
const entrar = async (interactivo = false) => (await import('../src/auth/login.js')).iniciarSesion({ interactivo });
const LAS_TRES = ['WebCampus', 'Inscripciones', 'SharePoint'];

describe('renovar la sesión sin ventana', () => {
  it('si se cierra al entrar a WebCampus, lo abre de nuevo y guarda las tres', async () => {
    const v = navegador(['www', null]);
    expect(await entrar()).toEqual({ ok: true, guardadas: LAS_TRES });
    expect(v).toHaveLength(2);
  });

  it('si se cierra en Inscripciones, sigue desde ahí sin volver a entrar a WebCampus', async () => {
    const v = navegador(['inscripciones', null]);
    expect(await entrar()).toEqual({ ok: true, guardadas: LAS_TRES });
    expect(v).toEqual([['www', 'inscripciones'], ['inscripciones', 'uadeeduar']]);
  });

  it('si se cierra en SharePoint, abre solo SharePoint', async () => {
    const v = navegador(['uadeeduar', null]);
    expect(await entrar()).toEqual({ ok: true, guardadas: LAS_TRES });
    expect(v[1]).toEqual(['uadeeduar']);
  });

  it('si se cierra dos veces, dice eso, no culpa a Microsoft y no lo abre una tercera', async () => {
    const v = navegador(['www', 'www', null]);
    const r = await entrar();
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(CAUSA);
    expect(r.motivo).not.toContain('Microsoft');
    expect(v).toHaveLength(2);
  });

  it('si se cierra dos veces con WebCampus ya guardado, lo cuenta junto con lo que guardó', async () => {
    navegador(['inscripciones', 'inscripciones']);
    const r = await entrar();
    expect(r).toMatchObject({ ok: true, guardadas: ['WebCampus'] });
    expect(r.motivo).toMatch(CAUSA);
  });

  it('un logout mientras estaba cerrado corta: no lo abre de nuevo ni guarda nada', async () => {
    const v = navegador(['www', null], () => { rmSync(perfil, { recursive: true }); });
    expect((await entrar()).ok).toBe(false);
    expect(v).toHaveLength(1);
    expect(existsSync(perfil)).toBe(false);
    expect(amb.llavero.size).toBe(0);
  });

  it('si el navegador ni siquiera arranca, es otra falla: se cuenta tal cual y no se reintenta', async () => {
    let veces = 0;
    amb.abrir = () => { veces++; throw new Error(NO_ARRANCA); };
    await expect(entrar()).rejects.toThrow('perfil en uso');
    expect(veces).toBe(1);
  });

  it('la ventana que cierra la persona no se vuelve a abrir', async () => {
    const v = navegador(['www', null]);
    expect((await entrar(true)).ok).toBe(false);
    expect(v).toHaveLength(1);
  });

  // Un solo tope de 45 segundos entre las dos aperturas, se cierre donde se cierre.
  it.each(['esperando a Microsoft', 'en la primera carga', 'durante el clic'])('si se cierra %s, la segunda apertura tiene solo el tiempo que queda', async (donde) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const enLaCarga = donde === 'en la primera carga';
    const enElClic = donde === 'durante el clic';
    navegador([enLaCarga ? null : 'www', null], () => {}, enElClic ? 0 : 31_000);
    const abrir = amb.abrir!;
    type Op = { timeout?: number } | undefined;
    const segunda: Record<string, number | undefined> = {};
    let aperturas = 0;
    amb.abrir = () => {
      const ctx = abrir() as { pages: () => { goto: (u: string, op?: Op) => Promise<void>; click: (s: string, op?: Op) => Promise<void>; waitForURL: (ok: unknown, op?: Op) => Promise<void> }[] };
      const page = ctx.pages()[0]!;
      const { goto, click, waitForURL } = page;
      if (++aperturas === 1) {
        if (enLaCarga) page.goto = async () => { vi.setSystemTime(Date.now() + 31_000); throw new Error(`page.goto: ${CERRADO}`); };
        if (enElClic) page.click = async () => { vi.setSystemTime(Date.now() + 31_000); throw new Error(`page.click: ${CERRADO}`); };
        return ctx;
      }
      page.goto = (u, op) => { segunda.goto ??= op?.timeout; return goto(u); };
      page.click = (s, op) => { segunda.click ??= op?.timeout; return click(s); };
      page.waitForURL = (ok, op) => { segunda.waitForURL ??= op?.timeout; return waitForURL(ok); };
      return ctx;
    };
    expect((await entrar()).guardadas).toEqual(LAS_TRES);
    expect(segunda).toEqual({ goto: 14_000, click: 10_000, waitForURL: 14_000 });
  });
});

it('uade_login cuenta que faltó algo cuando el navegador se cerró dos veces', async () => {
  const { registerLoginTools } = await import('../src/tools/login.js');
  navegador(['inscripciones', 'inscripciones']);
  let tool!: (a: object) => Promise<{ content: { text: string }[] }>;
  registerLoginTools({ registerTool: (_n: string, _c: object, f: typeof tool) => { tool = f; }, registerPrompt: () => {} } as never);
  const t = (await tool({})).content[0]!.text;
  expect(t).toContain('Sesión renovada sin ventana: WebCampus');
  expect(t).toMatch(CAUSA);
});

describe('leer Teams', () => {
  const POSTS = [{ autor: 'Docente Ficticia', fecha: '2031-03-10T12:00:00Z', texto: 'Hola' }];
  // Cada apertura: el error con el que falla, o null si llega a leer.
  function teams(fallas: (string | null)[], alFallar = () => {}) {
    let aperturas = 0;
    amb.abrir = () => {
      const falla = fallas[aperturas++] ?? null;
      const page = {
        goto: async () => {}, url: () => 'https://teams.cloud.microsoft/',
        locator: () => ({ count: async () => (falla ? 0 : 1) }),
        waitForTimeout: async () => { alFallar(); throw new Error(falla!); },
        evaluate: async () => POSTS,
      };
      return { pages: () => [page], newPage: async () => page, close: async () => {} };
    };
    return () => aperturas;
  }
  const leer = async () => new (await import('../src/sources/teams/index.js')).Teams().novedades('https://teams.microsoft.com/l/team/ficticio');

  it('si se cierra una vez, lo abre de nuevo y lee los mensajes', async () => {
    const aperturas = teams([`page.waitForTimeout: ${CERRADO}`, null]);
    expect(await leer()).toEqual(POSTS);
    expect(aperturas()).toBe(2);
  });

  it('si se cierra dos veces, dice la causa y no lo abre una tercera', async () => {
    const aperturas = teams([CERRADO, CERRADO, null]);
    await expect(leer()).rejects.toThrow(CAUSA);
    expect(aperturas()).toBe(2);
  });

  it('otra falla no lo abre de nuevo', async () => {
    const aperturas = teams(['page.goto: net::ERR_FAILED', null]);
    await expect(leer()).rejects.toThrow('net::ERR_FAILED');
    expect(aperturas()).toBe(1);
  });

  it('si el navegador ni siquiera arranca, es otra falla: se cuenta tal cual y no se reintenta', async () => {
    let veces = 0;
    amb.abrir = () => { veces++; throw new Error(NO_ARRANCA); };
    await expect(leer()).rejects.toThrow('perfil en uso');
    expect(veces).toBe(1);
  });

  it('un logout mientras estaba cerrado: pide iniciar sesión y no vuelve a crear el perfil', async () => {
    const aperturas = teams([CERRADO, null], () => { rmSync(perfil, { recursive: true }); });
    await expect(leer()).rejects.toMatchObject({ name: 'TeamsLoginError' });
    expect(aperturas()).toBe(1);
    expect(existsSync(perfil)).toBe(false);
  });

  it('si mientras estaba cerrado el perfil pasó a ser otro (logout y otra sesión), no lee con ese', async () => {
    const aperturas = teams([CERRADO, null], () => { rmSync(perfil, { recursive: true }); mkdirSync(join(perfil, 'Default'), { recursive: true }); });
    await expect(leer()).rejects.toMatchObject({ name: 'TeamsLoginError' });
    expect(aperturas()).toBe(1);
  });

  it('con una copia guardada, el motivo es que se cerró el navegador', async () => {
    const { Cache } = await import('../src/cache/cache.js');
    let ahora = 0;
    const c = new Cache(join(amb.home, 'copia.enc'), undefined, true, () => ahora);
    teams([CERRADO, CERRADO]);
    await c.get('x', 1, async () => 'vieja');
    ahora = 10;
    const r = await c.get('x', 1, leer);
    expect(r.value).toBe('vieja');
    expect(r.actualizado).toContain('se cerró el navegador que usa el MCP');
  });
});

// El texto lo escribe Playwright: si una versión nueva lo cambia, esto lo avisa.
describe.skipIf(!instalado)('con un navegador de verdad', { timeout: 60_000 }, () => {
  it('se reconoce que se cerró', async () => {
    const { chromium } = await vi.importActual<typeof import('playwright-core')>('playwright-core');
    const { seCerroSolo } = await import('../src/net/browser.js');
    const ctx = await chromium.launchPersistentContext('', { executablePath: instalado!.ruta, headless: true });
    const page = ctx.pages()[0]!;
    const esperas = [page.waitForURL('**/nunca'), page.waitForTimeout(50_000)].map((p) => p.catch((e: unknown) => e));
    await ctx.close();
    for (const err of [...(await Promise.all(esperas)), await page.goto('about:blank').catch((e: unknown) => e), await ctx.cookies().catch((e: unknown) => e)]) expect(seCerroSolo(err), String(err)).toBe(true);
  });
});
