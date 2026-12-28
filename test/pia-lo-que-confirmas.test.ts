// Lo que la persona lee al confirmar en PIA es lo que se hace: las condiciones de la clase, la ventana
// elegida y si la regularidad alcanza para la fecha de la mesa. Datos ficticios, sin red.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { resumenClase, resumenPrevio, type FuentesPrevio } from '../src/sources/pia/alta.js';
import { desdeElAlta, llevarAFinalizar } from '../src/sources/pia/navegador.js';
import { CONTROLES } from '../src/sources/pia/parse.js';
import { registerPiaTools } from '../src/tools/pia.js';
vi.mock('../src/cache/cache.js', async (original) => ({
  ...(await original<object>()),
  cache: { get: async (_k: string, _t: number, fn: () => Promise<unknown>) => ({ value: await fn(), actualizado: '2026-12-28T00:00:00.000Z' }) },
}));

const fx = (p: string) => readFileSync(new URL(`./fixtures/pia/${p}`, import.meta.url), 'utf8');
const navegador = elegirNavegador();

describe.skipIf(!navegador)('condiciones de la clase (navegador real, PIA de mentira)', { timeout: 60_000 }, () => {
  let server: Server, origen: string, ctx: BrowserContext;
  let altas: number, cambiar: (html: string) => string, cartel: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const campos = [...new URLSearchParams(raw).keys()];
        const tiene = (n: string) => campos.some((k) => k === n || k.startsWith(`${n}.`));
        const html = (h: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(h); };
        if (req.method === 'GET') return html(fx(req.url!.startsWith('/InscripcionFinalizar') ? 'finalizar-dos.html' : 'buscar.html'));
        if (tiene(CONTROLES.seleccionarMaterias)) return html(fx('materias.html'));
        if (tiene(CONTROLES.buscar)) return html(cambiar(fx('clases.html')).replace('</body>', `${cartel}</body>`));
        if (campos.some((k) => /\$btnCarritoAlta(\.x)?$/.test(k))) { altas++; return html(fx('clases-carrito.html')); }
        res.writeHead(302, { location: '/InscripcionFinalizar.aspx?param=FICTICIO' });
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    origen = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    ctx = await chromium.launchPersistentContext('', { executablePath: navegador!.ruta, headless: true });
  }, 60_000);
  afterAll(async () => { await ctx?.close(); server.close(); });
  beforeEach(() => { altas = 0; cambiar = (h) => h; cartel = ''; });

  async function agregar(mientrasConfirma: (page: Page) => Promise<unknown> = async () => {}) {
    const resumenes: string[] = [];
    const page = await ctx.newPage();
    const error = await llevarAFinalizar(page, `${origen}/InscripcionClaseBuscar.aspx?param=FICTICIO`, { codigo: '9.9.102', clase: '1616', turno: 'intensivo' }, async (r) => { resumenes.push(r); await mientrasConfirma(page); return true; }, origen)
      .then(() => null, (e: Error) => e.message);
    await page.close();
    return { resumenes, error };
  }

  it.each([
    ['falta el texto de las condiciones', (h: string) => h.replaceAll('hiddenOfertaAmpliadaDescripcion', 'hiddenOtroNombre')],
    ['el texto de las condiciones está vacío', (h: string) => h.replace(/value="Curso intensivo ficticio[^"]*"/, 'value=""')],
    ['no se sabe si la clase tiene condiciones', (h: string) => h.replace(/\$hiddenOfertaAmpliada"/g, '$$hiddenOtroNombre"')],
  ])('si %s, no pide confirmar ni agrega nada', async (_que, cambio) => {
    cambiar = cambio;
    const r = await agregar();
    expect(r.resumenes).toEqual([]);
    expect(altas).toBe(0);
    expect(r.error).toMatch(/condiciones.*no agregó nada al carrito/);
  });

  it('si las condiciones cambian mientras la persona confirma, no agrega nada', async () => {
    const r = await agregar((page) => page.evaluate(() => { document.querySelectorAll<HTMLInputElement>('input[name$="$hiddenOfertaAmpliadaDescripcion"]').forEach((i) => { i.value = 'Otras condiciones ficticias'; }); }));
    expect(r.resumenes).toHaveLength(1);
    expect(altas).toBe(0);
    expect(r.error).toMatch(/cambió mientras confirmabas.*no agregó nada al carrito/);
  });

  // El cartel frena el alta hasta que alguien lo acepta, como el de PIA.
  const pedirAceptar = `<div role="dialog" style="display:none"><p>Condición ficticia</p><button type="button">Aceptar</button></div><script>
    const d = document.querySelector('[role=dialog]'); let ok = false; let boton;
    document.querySelectorAll('input[name$="$btnCarritoAlta"]').forEach((b) => b.addEventListener('click', (e) => { if (!ok) { e.preventDefault(); boton = b; d.style.display = 'block'; } }));
    d.querySelector('button').onclick = () => { ok = true; boton.click(); };</script>`;

  it('con las condiciones mostradas y confirmadas, acepta el cartel de PIA', async () => {
    cartel = pedirAceptar;
    const r = await agregar();
    expect(r.resumenes[0]).toContain('retención de las cuotas');
    expect(r.error).toBeNull();
    expect(altas).toBe(1);
  });

  it('si PIA pide aceptar algo que no se mostró, no lo acepta y dice qué revisar', async () => {
    cartel = pedirAceptar;
    cambiar = (h) => h.replace('$hiddenOfertaAmpliada" value="True"', '$hiddenOfertaAmpliada" value="False"').replace(/value="Curso intensivo ficticio[^"]*"/, 'value=""');
    const r = await agregar();
    expect(r.resumenes).toHaveLength(1);
    expect(altas).toBe(0);
    expect(r.error).toMatch(/revisá el carrito/);
  });

  it('una pregunta del navegador que no se mostró tampoco se acepta', async () => {
    cartel = `<script>document.querySelectorAll('input[name$="$btnCarritoAlta"]').forEach((b) => { b.onclick = () => confirm('Condición ficticia'); });</script>`;
    cambiar = (h) => h.replace('$hiddenOfertaAmpliada" value="True"', '$hiddenOfertaAmpliada" value="False"').replace(/value="Curso intensivo ficticio[^"]*"/, 'value=""');
    expect((await agregar()).error).toMatch(/revisá el carrito/);
    expect(altas).toBe(0);
  });
});

it('si algo falla después del alta, no asegura que no haya inscripción: pudo apretar Finalizar la persona', async () => {
  const e = await desdeElAlta('la clase 1', async () => { throw new Error('x'); }).catch((x: Error) => x) as Error;
  expect(e.message).not.toContain('No se inscribió nada');
  expect(e.message).toMatch(/no apretó Finalizar.*si lo apretaste vos.*puede estar hecha/i);
});

const ventana = (nombre: string, hasta: string) => ({ sede: null, nombre, tipo: 'examenes' as const, abierta: true, desde: '2026-12-01', hasta, link: `https://pia.uade.edu.ar/Pia/InscripcionAgregar.aspx?param=${nombre}` });
const mesa = (fecha: string) => ({ sede: 'S', codigo: '9.9.201', materia: 'MATERIA', fecha, hora: '18:30', aula: null, clase: null, docentes: [] });

describe('regularidad y fecha de la mesa', () => {
  const preparar = async (vencimientoRegularidad: string | null, fechas: string[], fechaRegularizacion: string | null = '2025-01-15') => {
    vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00-03:00'), toFake: ['Date'] });
    try {
      const tools: Record<string, (a: object) => Promise<{ content: { text: string }[] }>> = {};
      const wc = {
        historial: async () => ({ materias: [{ codigo: '9.9.201', nombre: 'MATERIA', situacion: 'final_pendiente', fechaRegularizacion, vencimientoRegularidad }] }),
        correlativas: async () => ({ plan: '1', materias: [{ codigo: '9.9.201', nombre: 'MATERIA', anio: null, cuatrimestre: null, anteriores: [] }] }),
        examenesPrevios: async () => ({ cronogramas: [], filtro: '', examenes: fechas.map(mesa) }),
      };
      registerPiaTools({ registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; }, server: {} } as never, new Set(['pia.leer']) as never, wc as never, { ventanas: async () => [ventana('Previos', '2027-02-20')] } as never, {} as never);
      return (await tools.pia_prepare_enrollment!({ kind: 'exam', subject: '9.9.201' })).content[0]!.text;
    } finally { vi.useRealTimers(); }
  };

  it('vence antes de la mesa: lo dice, con el vencimiento y solo las fechas que no llegan', async () => {
    const aviso = (await preparar('2027-01', ['2027-01-20', '2027-03-01'])).split('\n').find((l) => l.startsWith('OJO'))!;
    expect(aviso).toContain('01/2027');
    expect(aviso).toContain('01/03/2027');
    expect(aviso).not.toContain('20/01/2027');
  });
  it('si el vencimiento está calculado, lo aclara', async () => {
    expect(await preparar(null, ['2027-03-01'])).toMatch(/Regularidad: vale hasta 01\/2027.*calculad[^]*OJO.*01\/03\/2027/);
  });
  it('si alcanza, o vence en el mes de la mesa, no avisa', async () => {
    expect(await preparar('2027-12', ['2027-03-01'])).not.toContain('OJO');
    expect(await preparar('2027-03', ['2027-03-15'])).not.toContain('OJO');
  });
  // La mesa que se confirma sale de PIA y puede no ser la del cronograma: el mes tiene que estar a la vista.
  it('siempre dice hasta qué mes vale, como lo publica WebCampus, sin el formato interno', async () => {
    const r = await preparar('2027-02', ['2027-01-20']);
    expect(r).toContain('Regularidad: vale hasta 02/2027');
    expect(r).not.toMatch(/2027-02|calculad/);
  });
  it('si no se sabe cuándo vence, lo dice', async () => {
    expect(await preparar(null, ['2027-03-01'], null)).toMatch(/No se sabe hasta cuándo vale tu regularidad/);
  });
});

it('una clase, con dos ventanas de materias abiertas: el resumen dice la elegida', async () => {
  const [a, b] = ['Cuatrimestre', 'Verano'].map((n) => ({ ...ventana(n, '2027-02-20'), tipo: 'inscripcion' as const }));
  const clase = { codigo: '9.9.201', materia: 'M', sede: 'S', clase: '1111', turno: 'NOCHE', dias: ['L'], horario: null, desde: null, hasta: null, regimenAprobacion: null };
  const fuentes = { ventanas: async () => [a!, b!], oferta: async () => [clase] } as never;
  const r = await resumenClase(fuentes, '9.9.201', '1111', b);
  expect(r).toContain('Verano');
  expect(r).not.toContain('Cuatrimestre');
  expect(await resumenClase(fuentes, '9.9.201', '1111')).toMatch(/Cuatrimestre.*Verano/);
});

describe('dos ventanas de previos abiertas', () => {
  const fuentes: FuentesPrevio = { ventanas: async () => [ventana('Primera', '2026-12-30'), ventana('Segunda', '2027-02-20')], examenes: async () => [mesa('2027-03-01')], puedeRendir: async () => ({ ok: true }) };

  it('sin elegir una, el resumen las muestra a las dos', async () => {
    expect(await resumenPrevio(fuentes, '9.9.201')).toMatch(/Primera.*30\/12\/2026.*Segunda.*20\/02\/2027/);
  });

  it('pia_add_to_cart confirma con la ventana elegida, que es la que abre', async () => {
    const tools: Record<string, (a: object, e: object) => Promise<{ content: { text: string }[] }>> = {};
    let mensaje = '', abierta = '';
    const nodo: Record<string, unknown> = { first: () => nodo, filter: () => nodo, waitFor: async () => {}, fill: async () => {}, click: async () => {} };
    const page = {
      goto: async (u: string) => { abierta = u; }, waitForURL: async () => {}, waitForLoadState: async () => {}, url: () => abierta, getByText: () => nodo,
      locator: (s: string) => (s.endsWith(' th') ? { allInnerTexts: async () => ['Sede', 'Clase', 'Vacantes', 'Materia', 'Turno', 'Día', 'Horario', 'Fecha'] }
        : s.endsWith(' tr') ? { filter: () => ({ first: () => nodo, count: async () => 1, nth: () => ({ locator: () => ({ allInnerTexts: async () => ['S', '1111', '5', 'MATERIA', 'NOCHE', 'LUNES', '18:30', '01/03/2027'] }) }) }) } : nodo),
    };
    const server = {
      registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; },
      server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput: async (p: { message: string }) => { mensaje = p.message; return { action: 'decline' }; } },
    };
    const wc = {
      historial: async () => ({ materias: [{ codigo: '9.9.201', nombre: 'MATERIA', situacion: 'final_pendiente', fechaRegularizacion: '2099-01-01', vencimientoRegularidad: null }] }),
      correlativas: async () => ({ plan: '1', materias: [{ codigo: '9.9.201', nombre: 'MATERIA', anio: null, cuatrimestre: null, anteriores: [] }] }),
      examenesPrevios: async () => ({ cronogramas: [], filtro: '', examenes: [mesa('2027-03-01')] }),
    };
    registerPiaTools(server as never, new Set(['pia.leer', 'pia.carrito']) as never, wc as never, { ventanas: fuentes.ventanas } as never, {} as never, async () => {}, async () => page as never);
    await tools.pia_add_to_cart!({ kind: 'exam', subject: '9.9.201', window: 'segunda' }, { signal: new AbortController().signal });
    expect(abierta).toContain('param=Segunda');
    expect(mensaje).toContain('Segunda');
    expect(mensaje).not.toContain('Primera');
  });
});
