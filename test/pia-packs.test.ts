// Packs anuales en PIA (InscripcionPackBuscar.aspx): parsers contra el HTML real del 07/12/2026 (sin datos
// de la alumna ni tokens) y el recorrido en un navegador real contra un servidor local. Lo que importa:
// busca y abre el detalle de cada pack, y nunca aprieta el carrito.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type BrowserContext } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { buscarPacks, parseDetallePack, parsePacks } from '../src/sources/pia/packs.js';

const fx = (p: string) => readFileSync(new URL(`./fixtures/pia/${p}`, import.meta.url), 'utf8');

describe('packs: la grilla de resultados', () => {
  it('lee cada pack con su sede, turno, año y vacantes', () => {
    const r = parsePacks(fx('packs-resultados.html'));
    expect(r.sinDatos).toBeNull();
    expect(r.packs).toEqual([
      { indice: 0, pack: '1678', regimen: 'PRESENCIAL', descripcion: '2N13121A', turno: 'NOCHE', plan: '13121', anio: 'SEGUNDO AÑO', sede: 'MONSERRAT', duracion: 'ANUAL', vacantes: 49 },
      { indice: 1, pack: '1031', regimen: 'PRESENCIAL', descripcion: '2NB13121A', turno: 'NOCHE', plan: '13121', anio: 'SEGUNDO AÑO', sede: 'BELGRANO', duracion: 'ANUAL', vacantes: 22 },
    ]);
  });
  it('sin packs para esa combinación devuelve el texto de PIA', () => {
    expect(parsePacks(fx('packs-sin-datos.html'))).toEqual({ packs: [], sinDatos: 'No se encuentran datos para mostrar.' });
  });
  it('antes de buscar no hay grilla ni aviso', () => {
    expect(parsePacks(fx('packs-buscar.html'))).toEqual({ packs: [], sinDatos: null });
  });
});

describe('packs: el detalle (la lupa)', () => {
  it('lee las materias del pack: clase, materia, días, horario, fechas, cuatrimestre y régimen de evaluación', () => {
    const c = parseDetallePack(fx('packs-detalle-0.html'));
    expect(c).toHaveLength(10);
    expect(c[0]).toEqual({
      clase: '5921', sede: 'MONSERRAT', modalidad: 'SEMANAL', turno: 'NOCHE', codigo: '3.4.230', materia: 'REDES DE DATOS', idioma: 'ESPAÑOL',
      dias: ['LU'], horario: '18:45 a 22:15', desde: '08/03/2027', hasta: '10/07/2027', periodo: '1er CUATR 2027', evaluacion: 'EXAMEN FINAL OBLIGATORIO',
    });
    expect(c.filter((x) => x.periodo.startsWith('1er')).length).toBe(5);
    expect(c.filter((x) => x.periodo.startsWith('2do')).length).toBe(5);
    expect(c.every((x) => x.dias.length === 1)).toBe(true);
  });
  it('si la página trae el detalle anterior además del pedido, toma el último (el de la lupa que se tocó)', () => {
    const c = parseDetallePack(fx('packs-detalle-1.html'));
    expect(c).toHaveLength(10);
    expect(c.every((x) => x.sede === 'BELGRANO')).toBe(true);
    expect(c[0]).toMatchObject({ clase: '1169', codigo: '3.4.208' });
  });
});

// ── El recorrido en el navegador ──────────────────────────────────────────────
const navegador = elegirNavegador();
interface Post { path: string; body: URLSearchParams }
let server: Server;
let origen: string;
let ctx: BrowserContext | null = null;
const posts: Post[] = [];
let respuestaBuscar = 'packs-resultados.html';

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const path = req.url ?? '/';
      const html = (f: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fx(f)); };
      const js = (s: string) => { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(s); };
      if (req.method === 'GET') {
        if (path === '/inscripciones') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><body>Inscripciones</body></html>'); }
        if (path.startsWith('/InscripcionPackBuscar.aspx')) return html('packs-buscar.html');
        // Lo que en PIA viene de WebResource.axd y Scripts/Inscripciones.js, reducido a lo que usa la página.
        if (path.startsWith('/WebResource.axd')) return js('function WebForm_PostBackOptions(t){this.eventTarget=t} function WebForm_DoPostBackWithOptions(o){__doPostBack(o.eventTarget,"")}');
        if (/Inscripciones\.js|ScriptResource\.axd/.test(path)) return js('function MostrarCargando(){}');
        res.writeHead(404); return res.end();
      }
      const body = new URLSearchParams(raw);
      posts.push({ path, body });
      const det = [...body.keys()].map((k) => /grdResultados\$ctl0(\d)\$btnVerDetalle\.x$/.exec(k)).find(Boolean);
      if (det) return html(`packs-detalle-${Number(det[1]) - 2}.html`);
      if (body.get('__EVENTTARGET') === 'ctl00$ContentPlaceHolder1$btnBuscar') return html(respuestaBuscar);
      res.writeHead(400); res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  origen = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  if (navegador) ctx = await chromium.launchPersistentContext('', { executablePath: navegador.ruta, headless: true });
}, 60_000);
afterAll(async () => { await ctx?.close(); server.close(); });

describe.skipIf(!navegador)('packs: recorrido en la ventana', { timeout: 60_000 }, () => {
  const abrir = async () => {
    const page = await ctx!.newPage();
    await page.goto(`${origen}/inscripciones`);
    return page;
  };

  it('abre PIA desde la ventana de inscripciones, elige turno y año, busca y abre el detalle de cada pack', async () => {
    posts.length = 0;
    respuestaBuscar = 'packs-resultados.html';
    const r = await buscarPacks(await abrir(), `${origen}/InscripcionPackBuscar.aspx?param=FICTICIO`, { turno: 'noche', anio: 2 }, origen);
    expect(r.packs.map((p) => [p.pack, p.sede, p.vacantes, p.clases.length])).toEqual([['1678', 'MONSERRAT', 49, 10], ['1031', 'BELGRANO', 22, 10]]);
    expect(r.turno).toBe('NOCHE');
    expect(r.anio).toBe('SEGUNDO AÑO');
    const buscar = posts.find((p) => p.body.get('__EVENTTARGET') === 'ctl00$ContentPlaceHolder1$btnBuscar')!;
    expect(buscar.body.get('ctl00$ContentPlaceHolder1$cboTurno')).toBe('10154');
    expect(buscar.body.get('ctl00$ContentPlaceHolder1$cboAnioAcademico')).toBe('10316');
  });

  it('nunca manda el carrito', async () => {
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.some((p) => [...p.body.keys()].some((k) => /btnCarrito|btnConfirmarCarrito|btnFinalizar/.test(k)))).toBe(false);
  });

  it('sin packs devuelve el texto de PIA y no abre ningún detalle', async () => {
    posts.length = 0;
    respuestaBuscar = 'packs-sin-datos.html';
    const r = await buscarPacks(await abrir(), `${origen}/InscripcionPackBuscar.aspx?param=FICTICIO`, { turno: 'NOCHE', anio: 4 }, origen);
    expect(r).toMatchObject({ packs: [], sinDatos: 'No se encuentran datos para mostrar.' });
    expect(posts.some((p) => [...p.body.keys()].some((k) => /btnVerDetalle/.test(k)))).toBe(false);
  });

  it('un turno que PIA no ofrece es un error de uso con las opciones', async () => {
    await expect(buscarPacks(await abrir(), `${origen}/InscripcionPackBuscar.aspx?param=FICTICIO`, { turno: 'madrugada', anio: 2 }, origen)).rejects.toThrow(/MAÑANA, TARDE, NOCHE/);
  });

  it('packs.ts no nombra el carrito ni Finalizar', () => {
    const src = readFileSync(new URL('../src/sources/pia/packs.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/btnCarrito|ConfirmarCarrito|btnFinalizar|CONTROLES\.(confirmarCarrito|finalizar)/);
  });
});
