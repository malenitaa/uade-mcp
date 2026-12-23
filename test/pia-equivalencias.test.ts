// Simulación de equivalencias: parsers contra fixtures sintéticas (misma estructura que PIA al 23/12/2026,
// sin datos reales) y el recorrido en un navegador real contra un servidor local. Lo que importa: llega a
// la grilla, nunca escribe el legajo y nunca aprieta "Imprimir Reporte".
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type BrowserContext } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { parseBuscador, parseSimulacion, simularEquivalencias } from '../src/sources/pia/equivalencias.js';

const fx = (p: string) => readFileSync(new URL(`./fixtures/pia-equivalencias/${p}`, import.meta.url), 'utf8');
const pagina = (v: Record<string, string>) => fx('simulador.html').replace(/\{\{(\w+)\}\}/g, (_, k: string) => v[k] ?? '');

describe('equivalencias: la grilla', () => {
  const r = parseSimulacion(pagina({ GRILLA: fx('grilla.html') }));
  it('agrupa las materias de destino por año', () => {
    expect(r.anios.map((a) => [a.anio, a.materias.length])).toEqual([['PRIMER AÑO', 3], ['SEGUNDO AÑO', 4]]);
    expect(r.mensaje).toBeNull();
  });
  it('con regla y origen aprobado: reconocida, con el número de regla aparte del nombre', () => {
    expect(r.anios[0]!.materias[0]).toEqual({
      orden: 1, codigo: '9.8.201', materia: 'FUNDAMENTOS FICTICIOS', estado: 'reconocida',
      origen: { codigo: '9.9.101', materia: 'ALGORITMIA FICTICIA', regla: '900111' },
      condicion: 'APROBADA', coloquio: 'No', soloPlanConjunto: '', informacionInterna: '',
    });
  });
  it('la misma materia en los dos planes, aprobada: reconocida y sin regla', () => {
    expect(r.anios[0]!.materias[1]).toMatchObject({ estado: 'reconocida', origen: { codigo: '9.9.102', regla: null } });
  });
  it('sin materia de origen: sin equivalencia', () => {
    expect(r.anios[0]!.materias[2]).toMatchObject({ codigo: '9.8.203', estado: 'sin_equivalencia', origen: null, condicion: '' });
    expect(r.anios[1]!.materias[3]).toMatchObject({ codigo: 'PPS99', estado: 'sin_equivalencia' });
  });
  it('origen NO APROBADA o sin condición: pendiente, con el texto de PIA tal cual', () => {
    expect(r.anios[1]!.materias[0]).toMatchObject({ estado: 'pendiente', condicion: 'NO APROBADA', origen: { materia: 'ANÁLISIS FICTICIO (PARTE A)', regla: '900114' } });
    expect(r.anios[1]!.materias[1]).toMatchObject({ estado: 'pendiente', condicion: '', origen: { regla: null } });
  });
  it('lee coloquio, plan conjunto e información interna', () => {
    expect(r.anios[1]!.materias[2]).toMatchObject({ estado: 'reconocida', coloquio: 'Si', soloPlanConjunto: 'Si', informacionInterna: 'NOTA INTERNA FICTICIA' });
  });
  it('grilla y aviso juntos (equivalencias "en proceso de actualización"): devuelve los dos', () => {
    const r2 = parseSimulacion(pagina({ GRILLA: fx('grilla.html'), MENSAJE: fx('mensaje-error.html') }));
    expect(r2.anios).toHaveLength(2);
    expect(r2.mensaje).toBe('2 campos del formulario contienen errores.');
  });
  it('sin grilla devuelve el error de PIA', () => {
    expect(parseSimulacion(pagina({ MENSAJE: fx('mensaje-error.html') }))).toEqual({ anios: [], mensaje: '2 campos del formulario contienen errores.' });
  });
});

describe('equivalencias: las ventanas de la lupa', () => {
  it('lee código, nombre, fechas y si está vigente', () => {
    expect(parseBuscador(fx('buscador-planes-destino.html'))).toEqual([
      { codigo: '9011', nombre: 'INGENIERÍA EN ROBÓTICA FICTICIA', desde: '02/11/2020', hasta: '', visible: true },
      { codigo: '9017', nombre: 'INGENIERÍA EN ROBÓTICA FICTICIA', desde: '01/10/2026', hasta: '', visible: false },
    ]);
    expect(parseBuscador(fx('buscador-carreras.html')).map((f) => f.codigo)).toEqual(['901', '902', 'P902', '903']);
  });
  it('"No existe información asociada" es una lista vacía', () => {
    expect(parseBuscador(fx('buscador-vacio.html'))).toEqual([]);
  });
});

// ── El recorrido en el navegador ──────────────────────────────────────────────
const navegador = elegirNavegador();
interface Post { path: string; body: URLSearchParams }
let server: Server;
let origen: string;
let ctx: BrowserContext | null = null;
const posts: Post[] = [];
let tipo = 'simulador';
let yaEntro = false; // con el acceso seguro ya hecho en esa sesión, WebCampus manda directo al simulador
const PLANES: Record<string, [string, string, string]> = { '9021': ['902', 'LIC. ROBÓTICA FICTICIA 09/10/2015', 'LIC. ROBÓTICA FICTICIA 18/08/2021'], '9011': ['901', 'ING. ROBÓTICA FICTICIA 01/01/1900', 'ING. ROBÓTICA FICTICIA 02/11/2020'] };
const CARRERAS: Record<string, string> = { '901': 'ING. ROBÓTICA FICTICIA 01/01/1900', '902': 'LIC. ROBÓTICA FICTICIA 09/10/2015' };

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      const html = (s: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(s); };
      const body = new URLSearchParams(raw);
      if (req.method === 'POST') posts.push({ path, body });
      if (path === '/Principal.aspx' && yaEntro) { res.writeHead(302, { location: '/Contenidos/SimuladorEquivalencias.aspx' }); return res.end(); }
      if (path === '/Principal.aspx') return html(fx('acceso.html').replace('{{TIPO}}', tipo));
      if (/portalintegraciones\.aspx$/i.test(path)) return html(fx('portal.html'));
      if (path === '/infousu.aspx') { res.writeHead(302, { location: '/Contenidos/SimuladorEquivalencias.aspx' }); return res.end(); }
      if (path === '/Contenidos/SimuladorEquivalencias.aspx') return html(fx('contenedor.html'));
      if (/CarreraBuscador\.aspx$/.test(path)) return html(req.method === 'POST' && (/ROBOT/i.test((body.get('txtNombreAbre') ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')) || /^P?90\d$/.test(body.get('txtCodigo') ?? '')) ? fx('buscador-carreras.html') : fx('buscador-vacio.html'));
      if (/PlanBuscador\.aspx$/.test(path)) return html(req.method !== 'POST' ? fx('buscador-planes-vacio.html') : url.searchParams.get('idAlumno') ? fx('buscador-planes-origen.html') : url.searchParams.get('idCarrera') === '901' ? fx('buscador-planes-destino.html') : fx('buscador-planes-vacio.html'));
      if (/AsignarEquivalenciaReglaSimular\.aspx$/.test(path)) {
        if (req.method === 'GET') return html(pagina({ CARTEL: fx('cartel.html') }));
        // Como PIA: valida el plan (y completa su carrera) o la carrera; lo que no existe queda sin descripción.
        const v: Record<string, string> = {};
        for (const lado of ['Origen', 'Destino']) {
          const plan = body.get(`ctl00$ContentPlaceHolder1$pesPlan${lado}$TextBoxCodigo`) ?? '';
          const carrera = body.get(`ctl00$ContentPlaceHolder1$pesCarrera${lado}$TextBoxCodigo`) ?? '';
          v[`Plan${lado}`] = plan;
          v[`Carrera${lado}`] = PLANES[plan]?.[0] ?? carrera;
          v[`Plan${lado}_DESC`] = PLANES[plan]?.[2] ?? '';
          v[`Carrera${lado}_DESC`] = CARRERAS[v[`Carrera${lado}`]!] ?? '';
        }
        if (body.get('__EVENTTARGET') === 'ctl00$ContentPlaceHolder1$btnBuscar') {
          if (v.PlanOrigen_DESC && v.PlanDestino_DESC) v.GRILLA = fx('grilla.html'); else v.MENSAJE = fx('mensaje-error.html');
        }
        return html(pagina(v));
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  origen = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  if (navegador) ctx = await chromium.launchPersistentContext('', { executablePath: navegador.ruta, headless: true });
}, 60_000);
afterAll(async () => { await ctx?.close(); server.close(); });

describe.skipIf(!navegador)('equivalencias: recorrido en la ventana', { timeout: 90_000 }, () => {
  const simular = async (pedido: Parameters<typeof simularEquivalencias>[1]) => {
    const page = await ctx!.newPage();
    try { return await simularEquivalencias(page, pedido, { webcampus: origen, pia: origen }); } finally { await page.close(); }
  };

  it('con el nombre de la carrera: pasa el acceso seguro, toma el plan propio y el vigente de destino, y lee la grilla', async () => {
    posts.length = 0;
    tipo = 'simulador';
    const r = await simular({ destino: 'ingeniería en robótica ficticia' });
    expect(r.origen).toEqual({ carrera: 'LIC. ROBÓTICA FICTICIA 09/10/2015', plan: '9021 LIC. ROBÓTICA FICTICIA 18/08/2021' });
    expect(r.destino).toEqual({ carrera: 'ING. ROBÓTICA FICTICIA 01/01/1900', plan: '9011 ING. ROBÓTICA FICTICIA 02/11/2020' });
    expect(r.aviso).toMatch(/vigentes a la fecha.*equivalencias_internas@uade\.edu\.ar/);
    expect(r.anios.flatMap((a) => a.materias).map((m) => m.estado)).toEqual(['reconocida', 'reconocida', 'sin_equivalencia', 'pendiente', 'pendiente', 'reconocida', 'sin_equivalencia']);
  });

  it('nunca manda "Imprimir Reporte" ni cambia el legajo', () => {
    const sim = posts.filter((p) => /ReglaSimular/.test(p.path));
    expect(sim.length).toBeGreaterThan(3);
    expect(posts.some((p) => /Imprimir|visorReporte/i.test(p.body.get('__EVENTTARGET') ?? '') || [...p.body.keys()].some((k) => /Imprimir/i.test(k)))).toBe(false);
    expect(sim.every((p) => p.body.get('ctl00$ContentPlaceHolder1$pesLegajo$TextBoxCodigo') === '900001')).toBe(true);
  });

  it('con los códigos de plan no abre ninguna lupa', async () => {
    posts.length = 0;
    const r = await simular({ planOrigen: '9021', planDestino: '9011' });
    expect(r.anios).toHaveLength(2);
    expect(posts.some((p) => /Buscador\.aspx/.test(p.path))).toBe(false);
  });

  it('una carrera con varios códigos es un error de uso con las opciones', async () => {
    await expect(simular({ destino: 'robot' })).rejects.toThrow(/más de una carrera.*901 \(INGENIERÍA EN ROBÓTICA FICTICIA\).*P902/);
  });

  it('por código de carrera elige esa', async () => {
    expect((await simular({ destino: '901' })).destino.plan).toMatch(/^9011 /);
  });

  it('una carrera que PIA no tiene y un plan que no existe son errores de uso', async () => {
    await expect(simular({ destino: 'astrología' })).rejects.toThrow(/no encuentra ninguna carrera/);
    await expect(simular({ planDestino: '99999' })).rejects.toThrow(/no reconoce el plan de destino "99999"/);
  });

  it('con el acceso seguro ya hecho (segunda simulación en la misma ventana), va directo al simulador', async () => {
    yaEntro = true;
    try {
      const r = await simular({ planOrigen: '9021', planDestino: '9011' });
      expect(r.anios).toHaveLength(2);
    } finally { yaEntro = false; }
  });

  it('si la pantalla de acceso es la de otro trámite, no sigue', async () => {
    tipo = 'notas';
    posts.length = 0;
    await expect(simular({ planDestino: '9011' })).rejects.toThrow(/acceso al simulador/);
    expect(posts).toHaveLength(0);
    tipo = 'simulador';
  });

  it('equivalencias.ts no nombra el botón de imprimir ni escribe el legajo', () => {
    const src = readFileSync(new URL('../src/sources/pia/equivalencias.ts', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toMatch(/Imprimir|visorReporte|pesLegajo|CAMPO\('Legajo'\)/);
  });

  // El simulador vive en pia.uade.edu.ar, no en inscripcionespia: con el otro host la ventanita del
  // acceso seguro nunca "llega" y la tool espera hasta vencer (pasó en la primera prueba en vivo).
  it('por defecto espera el portal y el simulador en pia.uade.edu.ar', async () => {
    const { PIA_EXAMEN } = await import('../src/sources/inscripciones/index.js');
    expect(PIA_EXAMEN).toBe('https://pia.uade.edu.ar');
    expect(readFileSync(new URL('../src/sources/pia/equivalencias.ts', import.meta.url), 'utf8')).toMatch(/sitios = \{ webcampus: WEBCAMPUS, pia: PIA_EXAMEN \}/);
  });
});
