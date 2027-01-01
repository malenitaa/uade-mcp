// Cuando WebCampus ya publicó el cuatrimestre que viene, los apuntes y el canal de Teams de las materias de
// los anteriores se siguen pudiendo leer.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levantar, WC, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

const pagina = (html: string) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const cursada = readFileSync(new URL('./fixtures/webcampus/cursada.html', import.meta.url), 'utf8');
// Las aulas de cada período, del más nuevo al más viejo. Las 90000x (las de la fixture) son del más viejo.
const PERIODOS: Record<string, () => Response> = {
  '2003': () => pagina(cursada.replaceAll('90000', '93000')),
  '2002': () => pagina(cursada.replaceAll('90000', '92000')),
  '2001': () => pagina(cursada),
};
let periodos: typeof PERIODOS;
let menu: string[]; // los períodos que muestra el menú de WebCampus
let s: Simulada;
const leidos = () => s.pedidos.flatMap((p) => /\/Home\.aspx\?Periodo=(\d+)/.exec(p)?.[1] ?? []);

beforeEach(async () => {
  periodos = { ...PERIODOS };
  menu = ['2003', '2002', '2001'];
  s = await levantar((u) => {
    if (u.origin === WC && u.pathname === '/HomeWC.aspx') return pagina(menu.map((p) => `<a href="/Principal.aspx?MenuItemId=0&amp;Periodo=${p}">Período ${p}</a>`).join(''));
    if (u.origin === WC && u.pathname === '/Home.aspx') return periodos[u.searchParams.get('Periodo')!]!();
    if (u.hostname !== 'uadeeduar.sharepoint.com') return undefined;
    const p = decodeURIComponent(u.pathname);
    if (p.endsWith('/Folders')) return Response.json({ value: [] });
    if (p.endsWith('/Files')) return Response.json({ value: [{ Name: 'guia.txt', ServerRelativeUrl: '/sites/Section_1/Materiales de clase/guia.txt', Length: '20' }] });
    return p.includes("/guia.txt'") ? new Response('Texto de la guía') : undefined;
  });
});
afterEach(async () => { await s.cerrar(); vi.resetModules(); });
const apuntes = (idAula: string, mas = {}) => s.llamar('webcampus_course_materials', { idAula, ...mas });

describe('apuntes de una materia que no es del último cuatrimestre', () => {
  it('se listan y se leen', async () => {
    expect((await apuntes('900001')).data.contenido).toEqual([expect.stringContaining('guia.txt')]);
    expect((await apuntes('900001', { read: 'guia' })).data.texto).toContain('Texto de la guía');
  });

  it('se buscan del más nuevo al más viejo y sin seguir de largo', async () => {
    expect((await apuntes('930001')).isError).toBe(false);
    expect(leidos()).toEqual(['2003']);
    expect((await apuntes('920001')).isError).toBe(false);
    expect(leidos()).toEqual(['2003', '2002']);
  });

  it('un aula que no está en ninguno se dice', async () => {
    const r = await apuntes('999999');
    expect(r).toMatchObject({ isError: true, texto: 'No encontré el aula 999999 en tus cursos.' });
    expect(leidos()).toEqual(['2003', '2002', '2001']);
  });

  it('un cuatrimestre del medio que no se entiende no tapa a los anteriores; si el aula no aparece, se dice eso', async () => {
    periodos['2002'] = () => pagina('<p>otra cosa</p>');
    expect((await apuntes('900001')).isError).toBe(false);
    expect((await apuntes('999999')).texto).toContain('UADE cambió la página');
  });

  it.each([
    ['no se entiende', '<p>otra cosa</p>', 'UADE cambió la página'],
    ['no se pudo procesar', 'No fue posible procesar su solicitud.', 'No fue posible procesar su solicitud'],
  ])('si el último cuatrimestre %s, se busca igual en los anteriores; si el aula no aparece, se dice eso', async (_, html, falla) => {
    periodos['2003'] = () => pagina(html);
    for (const id of ['920001', '900001']) expect((await apuntes(id)).data.contenido).toEqual([expect.stringContaining('guia.txt')]);
    const r = await apuntes('999999');
    expect(r.texto).toContain(falla);
    expect(r.texto).not.toContain('No encontré el aula');
  });

  it.each([
    ['la sesión vencida', () => new Response('x', { status: 401 })],
    ['WebCampus caído', () => new Response('x', { status: 503 })],
  ])('con %s en el último cuatrimestre se corta ahí, sin probar los demás', async (_, contestar) => {
    periodos['2003'] = contestar;
    expect((await apuntes('900001')).isError).toBe(true);
    expect(leidos()).toEqual(['2003']);
  });

  it('un cuatrimestre que salió del menú después de guardar la lista no frena la búsqueda', async () => {
    await s.llamar('webcampus_terms'); // guarda la lista con los tres
    menu = ['2003', '2001'];
    expect((await apuntes('900001')).data.contenido).toEqual([expect.stringContaining('guia.txt')]);
    expect((await apuntes('999999')).texto).toBe('No encontré el aula 999999 en tus cursos.');
    expect(leidos()).toEqual(['2003', '2001']);
  });

  it('si WebCampus se cae buscando, se dice eso y no que el aula no existe', async () => {
    periodos['2002'] = () => new Response('x', { status: 503 });
    const r = await apuntes('900001');
    expect(r.isError).toBe(true);
    expect(r.texto).not.toContain('No encontré el aula');
  });
});

it('teams_channel_news también encuentra una materia de un cuatrimestre anterior', async () => {
  const { registerTeamsTools } = await import('../src/tools/teams.js');
  type Tool = (a: { idAula: string; limit: number }) => Promise<{ content: { text: string }[]; isError?: boolean }>;
  let tool: Tool | undefined;
  const aula = (idAula: string) => ({ aulas: [{ idAula, materia: `MATERIA ${idAula}`, links: { teams: 'https://teams.microsoft.com/l/team/x' } }] });
  const wc = {
    periodos: async () => [{ id: '2', nombre: 'nuevo' }, { id: '1', nombre: 'viejo' }],
    cursada: async (p = '2') => ({ periodo: { id: p, nombre: '' }, ...aula(p === '2' ? '20' : '10') }),
    integrantes: async () => ({ docentes: [], otros: [] }),
  };
  registerTeamsTools({ registerTool: (_n: string, _c: unknown, f: Tool) => { tool = f; } } as never, new Set(['teams.leer_novedades']) as never, wc as never, { novedades: async () => [] } as never);
  const r = await tool!({ idAula: '10', limit: 10 });
  expect(r.isError).toBeFalsy();
  expect(JSON.parse(r.content[0]!.text).materia).toBe('MATERIA 10');
});
