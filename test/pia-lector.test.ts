// La lectura de PIA (materias de una ventana y búsqueda de clases) en un navegador real, contra un
// servidor local que sirve las fixtures sintéticas y anota cada POST. Lo que importa: lee la lista
// con el estado de cada materia, busca con materia, turno y días, y jamás toca el carrito.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type BrowserContext } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { buscarClases, leerMaterias, linkDeVentana } from '../src/sources/pia/lector.js';
import { CONTROLES } from '../src/sources/pia/parse.js';

const fx = (p: string) => readFileSync(new URL(`./fixtures/pia/${p}`, import.meta.url), 'utf8');
const fxInsc = (p: string) => readFileSync(new URL(`./fixtures/inscripciones/${p}`, import.meta.url), 'utf8');
const navegador = elegirNavegador();

interface Post { path: string; body: URLSearchParams }
let server: Server;
let origen: string;
let ctx: BrowserContext | null = null;
const posts: Post[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const path = req.url ?? '/';
      const html = (f: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fx(f)); };
      if (req.method === 'GET') {
        if (path.startsWith('/InscripcionClaseBuscar.aspx')) return html('buscar.html');
        if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><body>Inscripciones</body></html>'); }
        if (path.startsWith('/Home/ObtenerInscripciones')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(fxInsc('obtener.html')); }
        res.writeHead(404); return res.end();
      }
      const body = new URLSearchParams(raw);
      posts.push({ path, body });
      const tiene = (name: string) => [...body.keys()].some((k) => k === name || k.startsWith(`${name}.`));
      if (tiene(CONTROLES.seleccionarMaterias)) return html('materias.html');
      if (tiene(CONTROLES.buscar)) return html('clases.html');
      res.writeHead(400); res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  origen = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  if (navegador) ctx = await chromium.launchPersistentContext('', { executablePath: navegador.ruta, headless: true });
}, 60_000);
afterAll(async () => { await ctx?.close(); server.close(); });

const link = () => `${origen}/InscripcionClaseBuscar.aspx?param=FICTICIO`;
const botones = () => posts.map((p) => [...p.body.keys()].find((k) => /\$btn[A-Za-z]+(\.x)?$/.test(k))?.replace(/\.x$/, ''));

describe.skipIf(!navegador)('lectura de PIA en el navegador', { timeout: 60_000 }, () => {
  it('lista las materias de la ventana con su estado, sin buscar nada', async () => {
    posts.length = 0;
    const page = await ctx!.newPage();
    const r = await leerMaterias(page, link(), origen);
    expect(r).toMatchObject({ cicloLectivo: '2031', periodo: 'VERANO', carrera: 'LIC. FICTICIA (PLAN 99999)', turnos: ['INTENSIVO', 'NOCHE'] });
    expect(r.materias.map((m) => [m.codigo, m.info, Boolean(m.chk)])).toEqual([['9.9.101', 'Sin Clases en el Período', false], ['9.9.102', null, true], ['9.9.103', null, true]]);
    expect(botones()).toEqual([CONTROLES.seleccionarMaterias]);
    await page.close();
  });

  it('busca con materia, turno y días, lee las clases y no toca el carrito', async () => {
    posts.length = 0;
    const page = await ctx!.newPage();
    const r = await buscarClases(page, link(), { materias: ['9.9.102', '9.9.101'], turno: 'intensivo', dias: ['L', 'MI'] }, origen);
    expect(botones()).toEqual([CONTROLES.seleccionarMaterias, CONTROLES.buscar]);
    const buscar = posts[1]!.body;
    expect(buscar.get('ctl00$ContentPlaceHolder1$ucMateriaInscripcionBuscador$rptMaterias$ctl01$grdMaterias$ctl02$chkSeleccionar')).toBe('on');
    expect(buscar.get(CONTROLES.turno)).toBe('10155');
    expect(buscar.get('ctl00$ContentPlaceHolder1$chkLunes')).toBe('on');
    expect(buscar.get('ctl00$ContentPlaceHolder1$chkMiercoles')).toBe('on');
    expect(buscar.get('ctl00$ContentPlaceHolder1$chkMartes')).toBeNull();
    expect(r.materias.map((m) => m.codigo)).toEqual(['9.9.102', '9.9.101']);
    expect(r.materias[1]!.info).toBe('Sin Clases en el Período');
    expect(r.clases.map((c) => c.clase)).toEqual(['1616', '2020']);
    expect(r.clases[0]).toMatchObject({ codigo: '9.9.102', vacantes: 18, turno: 'INTENSIVO' });
    expect(r.clases[0]!.condiciones).toContain('retención de las cuotas');
    expect(posts.some((p) => [...p.body.keys()].some((k) => /btnCarritoAlta|btnConfirmarCarrito|Finalizar/.test(k)))).toBe(false);
    await page.close();
  });

  it('sin turno con varios, materia desconocida, solo materias sin clases, link ajeno: lo dice y no busca', async () => {
    posts.length = 0;
    const page = await ctx!.newPage();
    await expect(buscarClases(page, link(), { materias: ['9.9.102'] }, origen)).rejects.toThrow('INTENSIVO, NOCHE');
    await expect(buscarClases(page, link(), { materias: ['1.1.111'], turno: 'NOCHE' }, origen)).rejects.toThrow('9.9.101, 9.9.102, 9.9.103');
    const r = await buscarClases(page, link(), { materias: ['9.9.101'], turno: 'NOCHE' }, origen);
    expect(r.clases).toEqual([]);
    expect(r.materias[0]!.info).toBe('Sin Clases en el Período');
    await expect(buscarClases(page, 'https://evil.example/InscripcionClaseBuscar.aspx?param=x', { materias: ['9.9.102'] }, origen)).rejects.toThrow('no es de PIA');
    await expect(buscarClases(page, link(), { materias: ['1', '2', '3', '4', '5', '6', '7'] }, origen)).rejects.toThrow('entre 1 y 6');
    expect(botones().filter((b) => b === CONTROLES.buscar)).toEqual([]);
    await page.close();
  });

  it('el link firmado de una ventana se pide con la sesión del navegador y nunca se devuelve al modelo', async () => {
    posts.length = 0;
    const page = await ctx!.newPage();
    await page.goto(`${origen}/`);
    const link = await linkDeVentana(page, 'Cursos Regulares Intensivos (MRI) 2do Cuatrimestre 2030', origen);
    expect(link).toBe('https://inscripcionespia.uade.edu.ar/InscripcionClaseBuscar.aspx?param=ficticio');
    await expect(linkDeVentana(page, 'Bajas 2do Cuatrimestre 2030', origen)).rejects.toThrow('no aparece abierta');
    await expect(linkDeVentana(page, 'Otra ventana', origen)).rejects.toThrow('no aparece abierta');
    expect(posts).toEqual([]);
    await page.close();
  });

  it('lector.ts no agrega al carrito ni nombra Finalizar', () => {
    const src = readFileSync(new URL('../src/sources/pia/lector.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/btnCarritoAlta|confirmarCarrito|btnFinalizar|CONTROLES\.finalizar|CONTROLES\.terminos/);
  });
});
