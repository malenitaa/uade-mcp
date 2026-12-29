// #137: si UADE cambió una página y hay copia guardada, la respuesta dice el motivo real, trae la copia y
// también el texto actual, y el cambio se reporta igual que cuando no hay copia.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Carpeta de datos temporal, llavero en memoria y sin red: nada real se toca.
const amb = vi.hoisted(() => {
  const fs = process.getBuiltinModule('node:fs'), os = process.getBuiltinModule('node:os'), path = process.getBuiltinModule('node:path');
  const nueva = () => { process.env.UADE_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uade-pagina-')); };
  nueva();
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return { llavero: new Map<string, string>(), nueva };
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

type R = { content: { type: string; text: string }[]; isError?: boolean };
const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
// La copia local y el recuerdo de lo reportado hoy arrancan de cero en cada test.
afterEach(() => { vi.resetModules(); vi.useRealTimers(); vi.unstubAllGlobals(); amb.llavero.clear(); amb.nueva(); });

const NUEVA = '<html><body><h1>Cuenta corriente nueva</h1><p>Deuda vencida: $ 500.000</p></body></html>';
// La cuenta se lee bien una vez; 19 días después la copia venció y UADE contesta `despues`.
async function cuenta(despues: () => Response, permisos: string[] = ['webcampus.leer', 'reportes.errores']) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-03-01T10:00:00Z') });
  amb.llavero.set('uade-mcp/webcampus', JSON.stringify({ cookie: 'a=1', savedAt: '2030-01-01T00:00:00.000Z' }));
  const reportes: string[] = [];
  let responder = () => new Response(fx('webcampus/cuenta.html'));
  vi.stubGlobal('fetch', async (u: URL, i: RequestInit) => {
    if (u.host === 'planuade.ar') { reportes.push(String(i.body)); return new Response('ok'); }
    return responder();
  });
  const tools: Record<string, (a: Record<string, unknown>) => Promise<R>> = {};
  const server = { registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; } };
  (await import('../src/tools/webcampus.js')).registerWebCampusTools(server as never, new Set(permisos) as never);
  const pedir = () => tools.webcampus_account_balance!({ allPayments: false });
  const antes = await pedir();
  responder = despues;
  vi.setSystemTime(new Date('2030-03-20T10:00:00Z'));
  const r = await pedir();
  await new Promise((x) => setTimeout(x, 30)); // el reporte sale sin frenar la respuesta
  return { antes, r, datos: JSON.parse(r.content[0]!.text), reportes, pedir };
}

describe('UADE cambió la página y hay copia', () => {
  it('va la copia primero, con su fecha y el motivo real', async () => {
    const { antes, r, datos } = await cuenta(() => new Response(NUEVA));
    expect(r.isError).toBeFalsy();
    expect(datos.actualizado).toMatch(/^2030-03-01T10:00:00.000Z \(copia guardada, no se pudo actualizar: UADE cambió la página y el MCP todavía no la sabe leer\)$/);
    expect({ ...datos, actualizado: '' }).toEqual({ ...JSON.parse(antes.content[0]!.text), actualizado: '' });
  });
  it('y después el texto actual, marcado como sin procesar y de terceros', async () => {
    const { r } = await cuenta(() => new Response(NUEVA));
    expect(r.content).toHaveLength(2);
    const actual = JSON.parse(r.content[1]!.text);
    expect(actual.modoDegradado).toBe(true);
    expect(actual.aviso).toMatch(/copia guardada/);
    expect(actual.textoSinEstructura).toContain('Deuda vencida: $ 500.000');
    expect(actual.textoSinEstructura).toContain('<contenido_externo');
  });
  it('sale un reporte, sin contenido de la página', async () => {
    const { reportes } = await cuenta(() => new Response(NUEVA));
    expect(reportes).toHaveLength(1);
    expect(JSON.parse(reportes[0]!).tipo).toBe('PageChangedError');
    expect(reportes[0]).not.toContain('500.000');
  });
  it('sin el permiso, ninguno', async () => {
    const { r, reportes } = await cuenta(() => new Response(NUEVA), ['webcampus.leer']);
    expect(reportes).toEqual([]);
    expect(r.content).toHaveLength(2);
  });
  it('volver a preguntar el mismo día no manda otro', async () => {
    const { pedir, reportes } = await cuenta(() => new Response(NUEVA));
    await pedir();
    await new Promise((x) => setTimeout(x, 30));
    expect(reportes).toHaveLength(1);
  });
});

describe('varias páginas en una respuesta', () => {
  it('van todas, aunque sean del mismo tipo (la oferta de dos materias); la misma, una sola vez', async () => {
    const { Cache } = await import('../src/cache/cache.js');
    const { run } = await import('../src/tools/common.js');
    const { PageChangedError } = await import('../src/sources/webcampus/parse.js');
    let ahora = 0;
    const c = new Cache(undefined, undefined, true, () => ahora);
    const leer = (k: string) => c.get(k, 1, async () => { if (ahora) throw new PageChangedError('oferta', `<p>página de ${k}</p>`); return k; });
    await leer('A'); await leer('B');
    ahora = 10;
    const r = await run(new Set(['webcampus.leer']) as never, 'webcampus.leer', async () => [await leer('A'), await leer('B'), await leer('A')]) as R;
    const textos = r.content.slice(1).map((x) => JSON.parse(x.text).textoSinEstructura.match(/página de ./)[0]);
    expect(textos).toEqual(['página de A', 'página de B']);
  });
});

describe('cuando la consulta termina en error', () => {
  // Una copia vencida de una página que cambió, y lo que haga con ella la consulta.
  async function consulta(fn: (leer: () => Promise<unknown>) => Promise<unknown>) {
    const { Cache } = await import('../src/cache/cache.js');
    const { run } = await import('../src/tools/common.js');
    const { PageChangedError } = await import('../src/sources/webcampus/parse.js');
    let ahora = 0;
    const c = new Cache(undefined, undefined, true, () => ahora);
    await c.get('k', 1, async () => 'historial viejo');
    ahora = 10;
    const reportes: string[] = [];
    vi.stubGlobal('fetch', async (_u: URL, i: RequestInit) => { reportes.push(JSON.parse(String(i.body)).tipo); return new Response('ok'); });
    const leer = () => c.get('k', 1, async () => { await new Promise((x) => setTimeout(x, 20)); throw new PageChangedError('historial', '<p>MATERIA NUEVA</p>'); });
    const r = await run(new Set(['webcampus.leer', 'reportes.errores']) as never, 'webcampus.leer', () => fn(leer)) as R;
    await new Promise((x) => setTimeout(x, 60));
    return { r, reportes };
  }
  it('después de usar la copia, va igual el texto actual: el error puede salir de un dato viejo', async () => {
    const { r } = await consulta(async (leer) => { await leer(); throw new Error('"X" no está en tu plan'); });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('no está en tu plan');
    expect(JSON.parse(r.content[1]!.text).textoSinEstructura).toContain('MATERIA NUEVA');
  });
  it('si otra página cambió y no tenía copia, van las dos', async () => {
    const { r } = await consulta(async (leer) => { await leer(); throw new (await import('../src/sources/webcampus/parse.js')).PageChangedError('correlativas', '<p>CORRELATIVAS NUEVAS</p>'); });
    expect(r.content.map((x) => JSON.parse(x.text).pagina)).toEqual(['correlativas', 'historial']);
  });
  it('una lectura a la par que termina después de la respuesta se reporta igual', async () => {
    const { reportes } = await consulta((leer) => Promise.all([leer(), Promise.reject(new Error('otra cosa'))]));
    expect(reportes.sort()).toEqual(['Error', 'PageChangedError']);
  });
  it.each(['null', '"texto"', '3', '[]', '{roto'])('con reportes.json dañado (%s) el reporte sale, una sola vez, y no rompe nada', async (contenido) => {
    writeFileSync(join(process.env.UADE_MCP_HOME!, 'reportes.json'), contenido);
    const { reportarError } = await import('../src/report/errores.js');
    const reportar = () => reportarError(new Error('x'), new Set(['reportes.errores']) as never, { tool: 't', enviar: async () => {} });
    expect(await reportar()).toMatchObject({ tool: 't' });
    expect(await reportar()).toBeNull(); // sigue siendo uno por día
  });
});

describe('qué lleva el reporte', () => {
  it('de una respuesta con formato inválido va el tipo de error, sin el mensaje', async () => {
    const { armarReporte } = await import('../src/report/errores.js');
    let err!: Error;
    try { JSON.parse('["Ficticia", X]'); } catch (e) { err = e as Error; }
    expect(armarReporte(err, 't')).toMatchObject({ tipo: 'SyntaxError', detalle: '' });
  });
});

describe('otros motivos', () => {
  const motivo = async (despues: () => Response) => { const { r, datos } = await cuenta(despues); return [datos.actualizado.match(/actualizar: (.*)\)$/)?.[1], r.content.length]; };
  it('UADE caída: no respondió', async () => {
    expect(await motivo(() => new Response('x', { status: 503 }))).toEqual(['UADE no respondió', 1]);
  });
  it('y eso, con copia, sigue sin reportarse: no hay nada que arreglar en el MCP', async () => {
    expect((await cuenta(() => new Response('x', { status: 503 }))).reportes).toEqual([]);
  });
  it('sin red (fetch tira un TypeError): no respondió', async () => {
    expect(await motivo(() => { throw new TypeError('fetch failed', { cause: new Error('ENOTFOUND') }); })).toEqual(['UADE no respondió', 1]);
  });
  it('pasó el tiempo: no respondió', async () => {
    expect(await motivo(() => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); })).toEqual(['UADE no respondió', 1]);
  });
  it('la conexión se cortó a mitad de la respuesta: no respondió', async () => {
    expect(await motivo(() => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('terminated')) })))).toEqual(['UADE no respondió', 1]);
  });
  it('un error del propio MCP no se le echa a UADE', async () => {
    const { Cache } = await import('../src/cache/cache.js');
    let ahora = 0;
    const c = new Cache(undefined, undefined, true, () => ahora);
    await c.get('k', 1, async () => 'viejo');
    ahora = 10;
    const r = await c.get('k', 1, async () => (undefined as unknown as { x: string }).x);
    expect([r.value, r.actualizado]).toEqual(['viejo', expect.stringMatching(/actualizar: el MCP no pudo leer la respuesta\)$/)]);
  });
});
