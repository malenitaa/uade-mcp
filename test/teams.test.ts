// teams_channel_news: del canal General salen solo los mensajes del equipo docente de la materia.
import { describe, expect, it, vi } from 'vitest';

// Nada real: carpeta de datos temporal, copia local apagada, llavero de mentira.
vi.hoisted(() => {
  const casa = process.getBuiltinModule('node:fs').mkdtempSync(process.getBuiltinModule('node:os').tmpdir() + '/teams-');
  process.env.UADE_MCP_HOME = casa;
  process.env.UADE_MCP_CACHE = '0';
  process.env.UADE_MCP_AVISO_VERSION = '0';
});
vi.mock('@napi-rs/keyring', () => ({ Entry: class { getPassword() { return null; } setPassword() {} deletePassword() { return true; } } }));

import { delEquipoDocente } from '../src/sources/teams/index.js';
import { registerTeamsTools } from '../src/tools/teams.js';

const DOCENTES = [{ nombre: 'PEREZ GOMEZ, MARIA LAURA', email: 'mperez@ejemplo.edu' }, { nombre: 'Ñandú, José', email: null }];
const POSTS = [
  { autor: 'María Laura Perez Gomez', fecha: '2031-03-10T12:00:00Z', texto: 'Subí la guía 2' },
  { autor: 'Alumno Ficticio', fecha: '2031-03-09T12:00:00Z', texto: 'Profe, falto el martes por un tema de salud' },
  { autor: 'José Ñandú', fecha: '2031-03-08T12:00:00Z', texto: 'El parcial pasa al 20/04' },
  { autor: null, fecha: '2031-03-07T12:00:00Z', texto: 'mensaje sin autor legible' },
];

let lecturas = 0;
async function llamar(integrantes: () => Promise<{ docentes: typeof DOCENTES; otros: string[] }>, posts = POSTS, limit = 10) {
  let cb: (a: { idAula: string; limit: number }) => Promise<{ content: { text: string }[]; isError?: boolean }>;
  const server = { registerTool: (_n: string, _c: unknown, f: typeof cb) => { cb = f; } };
  const wc = { cursada: async () => ({ aulas: [{ idAula: '1', materia: 'MATERIA FICTICIA', links: { teams: 'https://teams.microsoft.com/l/team/x' } }] }), integrantes };
  lecturas = 0;
  registerTeamsTools(server as never, new Set(['teams.leer_novedades']) as never, wc as never, { novedades: async () => { lecturas++; return posts; } } as never);
  const r = await cb!({ idAula: '1', limit });
  return { texto: r.content[0]!.text, error: r.isError === true };
}
const curso = async () => ({ docentes: DOCENTES, otros: ['FICTICIO, ALUMNO', 'PEREZ, MARIA'] });

describe('teams_channel_news y los compañeros', () => {
  it('reconoce a un docente aunque Teams y WebCampus escriban el nombre distinto (orden, tildes, mayúsculas)', () => {
    expect(delEquipoDocente('María Laura Perez Gomez', DOCENTES)).toBe(true);
    expect(delEquipoDocente('Maria Perez', DOCENTES)).toBe(true);
    expect(delEquipoDocente('José Ñandú', DOCENTES)).toBe(true);
  });
  it('no toma por docente a quien comparte una sola palabra del nombre, ni a un autor vacío', () => {
    expect(delEquipoDocente('María Fernández', DOCENTES)).toBe(false);
    expect(delEquipoDocente('Perez', DOCENTES)).toBe(false);
    expect(delEquipoDocente(null, DOCENTES)).toBe(false);
    expect(delEquipoDocente('Alumno Ficticio', [])).toBe(false);
  });
  it('devuelve los mensajes del equipo docente; de los demás no sale ni el nombre ni el texto, solo cuántos son y dónde ver los integrantes', async () => {
    const { texto } = await llamar(curso);
    expect(texto).toContain('Subí la guía 2');
    expect(texto).toContain('El parcial pasa al 20/04');
    expect(texto).not.toMatch(/Alumno Ficticio|salud|sin autor legible/);
    const r = JSON.parse(texto);
    expect(r.novedades).toHaveLength(2);
    expect(r.noMostrados).toMatch(/^2 mensajes/);
    expect(r.noMostrados).toContain('Integrantes');
  });
  it('si no se puede saber quiénes son los docentes, no entrega ningún mensaje y ni siquiera abre Teams', async () => {
    const { texto, error } = await llamar(async () => { throw new Error('WebCampus respondió 503'); });
    expect(error).toBe(true);
    expect(texto).not.toMatch(/Subí la guía|Alumno Ficticio|salud/);
    expect(lecturas).toBe(0);
  });
  it('una compañera con nombre parecido al de una docente (figura en Integrantes como alumna) no pasa por docente', async () => {
    const posts = [{ autor: 'María Pérez', fecha: '2031-03-11T12:00:00Z', texto: 'Profe, no entiendo el punto 3' }, ...POSTS];
    const { texto } = await llamar(curso, posts);
    expect(texto).not.toMatch(/punto 3|María Pérez/);
    expect(texto).toContain('Subí la guía 2');
  });
  it('el límite se aplica después de filtrar: un aviso docente no se pierde porque haya mensajes más nuevos de otras personas', async () => {
    const nuevos = [1, 2, 3].map((n) => ({ autor: 'Alumno Ficticio', fecha: `2031-03-1${n + 1}T12:00:00Z`, texto: `consulta ${n}` }));
    const r = JSON.parse((await llamar(curso, [...nuevos, ...POSTS], 2)).texto);
    expect(r.novedades.map((p: { texto: string }) => p.texto)).toEqual(['Subí la guía 2', 'El parcial pasa al 20/04']);
  });
  it('el aviso de lo no mostrado no afirma que todo es de compañeros: puede ser un docente cuyo nombre no coincide', async () => {
    expect(JSON.parse((await llamar(curso)).texto).noMostrados).toMatch(/docente.*no coincid/);
  });
});
