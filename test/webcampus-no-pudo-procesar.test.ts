// #266: a veces WebCampus contesta, en lugar de la página pedida, solo "No fue posible procesar su
// solicitud". Es un error suyo: no cambió la página ni se arregla actualizando el MCP.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

const FRASE = 'No fue posible procesar su solicitud.';
const pagina = (html: string) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const deError = () => pagina(`<html><head><title>${FRASE}</title></head><body><form><span>${FRASE}</span></form></body></html>`);
const fx = (p: string) => readFileSync(new URL(`./fixtures/webcampus/${p}`, import.meta.url), 'utf8');

let respuestas: Record<string, (u: URL) => Response>; // por página; lo que no está sale de las fixtures
let s: Simulada;
beforeEach(async () => {
  // Antes de levantar el servidor: la copia local toma el reloj al crearse.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-10-19T10:00:00Z') });
  respuestas = {};
  s = await levantar((u) => (u.origin === WC ? respuestas[u.pathname]?.(u) : undefined));
});
afterEach(async () => { vi.useRealTimers(); await s.cerrar(); vi.resetModules(); });
const agenda = () => s.llamar('webcampus_news', { allEvents: true });

describe('WebCampus no pudo procesar el pedido', () => {
  it('se dice que es un error de WebCampus, no que cambió la página ni que hay que actualizar', async () => {
    respuestas['/MiContenido/Eventos.aspx'] = deError;
    const r = await agenda();
    expect(r.isError).toBe(true);
    expect(r.texto).toContain('WebCampus');
    expect(r.texto).toContain('No fue posible procesar su solicitud');
    expect(r.texto).toContain('más tarde');
    expect(r.texto).toContain('No repitas el pedido ahora'); // #278: con "probá de nuevo más tarde" solo, el modelo lo repetía enseguida
    expect(r.texto).toContain('si otra consulta puede responder aunque sea una parte, usala'); // y sin esto dejaba de mirar la portada
    expect(r.texto).not.toMatch(/cambió la página|actualizar el MCP|modoDegradado/);
  });

  it('con una copia guardada, va la copia con ese motivo', async () => {
    respuestas['/MiContenido/Eventos.aspx'] = () => pagina(fx('eventos.html'));
    const antes = await agenda();
    respuestas['/MiContenido/Eventos.aspx'] = deError;
    vi.setSystemTime(new Date('2030-10-19T20:00:00Z'));
    const r = await agenda();
    expect(r.data.eventos).toEqual(antes.data.eventos);
    expect(r.data.eventos).toHaveLength(2);
    expect(r.data.actualizado).toBe('19/10/2030 07:00 (copia guardada, no se pudo actualizar: WebCampus no pudo procesar el pedido)');
  });

  it.each([
    ['webcampus_course_program', { subject: 'MATERIA QUE NO EXISTE' }, 'no está en tu plan'],
    ['webcampus_course_materials', { idAula: '999999' }, 'No encontré el aula'],
  ])('%s avisa que miró una copia guardada aunque su respuesta no traiga la fecha de esa copia', async (tool, args, respuesta) => {
    expect((await s.llamar(tool, args)).textos.join()).not.toContain('copia guardada');
    for (const p of ['/HistorialAcademico/Plan_Acedemico.aspx', '/HomeWC.aspx', '/Home.aspx']) respuestas[p] = deError;
    vi.setSystemTime(new Date('2030-10-22T10:00:00Z'));
    const { texto, textos } = await s.llamar(tool, args);
    expect(texto).toContain(respuesta);
    const avisos = textos.filter((t) => /copia guardada.*No fue posible procesar su solicitud/.test(t));
    expect(avisos).toHaveLength(1); // uno solo, aunque hayan fallado varias páginas
    expect(textos.join()).not.toContain('cambió');
  });

  const cuerpo = (html: string) => `<html><head><title>WebCampus</title></head><body>${html}</body></html>`;
  it.each([
    ['con otro título', cuerpo(FRASE)],
    ['con &nbsp;', cuerpo('No fue posible procesar su&nbsp;solicitud.')],
    ['con un espacio como entidad', cuerpo('No fue posible procesar su&#32;solicitud.')],
    ['con un salto de línea', cuerpo('No fue posible procesar su\n  solicitud')],
    ['partida con <br>', cuerpo('No fue posible procesar<br>su solicitud.')],
    ['solo en el título', `<html><head><title>${FRASE}</title></head><body></body></html>`],
  ])('se reconoce la frase %s', async (_, html) => {
    respuestas['/MiContenido/Eventos.aspx'] = () => pagina(html);
    const r = await agenda();
    expect(r.isError).toBe(true);
    expect(r.texto).toContain('Es un error de WebCampus');
  });

  it('vale también para lo que se pide con un formulario', async () => {
    const { WebCampusClient } = await import('../src/sources/webcampus/client.js');
    respuestas['/HistorialAcademico/Plan_Acedemico.aspx'] = deError;
    const c = new WebCampusClient({ load: () => 'a=1', save: () => {} });
    await expect(c.postback('/HistorialAcademico/Plan_Acedemico.aspx', {}, 'x')).rejects.toThrow('No fue posible procesar su solicitud');
  });

  it('en un cuatrimestre viejo, no frena la búsqueda de un aula en los demás', async () => {
    const cursada = fx('cursada.html');
    respuestas['/HomeWC.aspx'] = () => pagina(['2003', '2002', '2001'].map((p) => `<a href="/Principal.aspx?MenuItemId=0&amp;Periodo=${p}">Período ${p}</a>`).join(''));
    const porPeriodo: Record<string, () => Response> = { '2003': () => pagina(cursada.replaceAll('90000', '93000')), '2002': deError, '2001': () => pagina(cursada) };
    respuestas['/Home.aspx'] = (u) => porPeriodo[u.searchParams.get('Periodo')!]!();
    const { WebCampus } = await import('../src/sources/webcampus/index.js');
    const { buscarAula } = await import('../src/tools/aula.js');
    expect((await buscarAula(new WebCampus(), '900001')).idAula).toBe('900001');
    await expect(buscarAula(new WebCampus(), '999999')).rejects.toThrow('No fue posible procesar su solicitud');
  });
});

describe('lo que no es ese error', () => {
  it('una página que cambió sigue avisando que cambió, aunque nombre esa frase', async () => {
    respuestas['/MiContenido/Eventos.aspx'] = () => pagina(`<h1>Agenda nueva</h1><p>Charla ficticia</p><div style="display:none">${FRASE}</div>`);
    const r = await agenda();
    expect(r.data).toMatchObject({ modoDegradado: true, aviso: expect.stringContaining('UADE cambió la página') });
    expect(r.data.textoSinEstructura).toContain('Charla ficticia');
  });

  it('una página sana que trae la frase escondida se lee igual', async () => {
    respuestas['/MiContenido/Eventos.aspx'] = () => pagina(fx('eventos.html').replace('</body>', `<div style="display:none">${FRASE}</div></body>`));
    expect((await agenda()).data.eventos).toHaveLength(2);
  });

  it.each([
    ['en un comentario', `<!-- ${FRASE} -->`],
    ['en un elemento oculto', `<div style="display: none">${FRASE}</div>`],
    ['en un elemento oculto, con otros espacios', `<div style="color:red; display:  none">${FRASE}</div>`],
    ['en un elemento oculto, en mayúsculas', `<div style="DISPLAY : NONE">${FRASE}</div>`],
    ['en un elemento con visibility', `<div style="visibility:hidden">${FRASE}</div>`],
    ['en un elemento con hidden', `<div hidden>${FRASE}</div>`],
    ['en un elemento oculto por clase', `<div class="alert d-none">${FRASE}</div>`],
    ['en un script', `<script>var error = "${FRASE}";</script>`],
  ])('una agenda sin eventos que trae la frase %s sigue siendo una agenda vacía', async (_, html) => {
    respuestas['/MiContenido/Eventos.aspx'] = () => pagina(`<body><div id="ctl00_ContentPlaceHolderMain_Pnl_Tabs"></div>${html}</body>`);
    const r = await agenda();
    expect(r.isError).toBeFalsy();
    expect(r.data.actualizado).toBe('19/10/2030 07:00');
    expect(r.data.modoDegradado).toBeUndefined();
  });
});
