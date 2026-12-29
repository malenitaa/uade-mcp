// teams_channel_news: la cantidad pedida se respeta siempre, también con la copia local ya guardada (#165).
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Nada real: carpeta de datos temporal, copia local prendida, llavero en memoria.
const llavero = vi.hoisted(() => {
  process.env.UADE_MCP_HOME = process.getBuiltinModule('node:fs').mkdtempSync(process.getBuiltinModule('node:os').tmpdir() + '/teams-limite-');
  process.env.UADE_MCP_AVISO_VERSION = '0';
  delete process.env.UADE_MCP_CACHE;
  return new Map<string, string>();
});
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    private readonly k: string;
    constructor(servicio: string, cuenta: string) { this.k = `${servicio}/${cuenta}`; }
    getPassword() { return llavero.get(this.k) ?? null; }
    setPassword(v: string) { llavero.set(this.k, v); }
    deletePassword() { return llavero.delete(this.k); }
  },
}));

import { cache, TTL } from '../src/cache/cache.js';
import { registerTeamsTools } from '../src/tools/teams.js';

// 12 avisos de la docente, del más nuevo al más viejo, con un mensaje de otra persona después de cada uno.
const canal = Array.from({ length: 12 }, (_, i) => [
  { autor: 'Docente Ficticia', fecha: null, texto: `aviso ${i}` },
  { autor: 'Alumno Ficticio', fecha: null, texto: `consulta ${i}` },
]).flat();
const avisos = (n: number) => canal.filter((p) => p.texto.startsWith('aviso')).slice(0, n).map((p) => p.texto);

let lecturas = 0;
let tool: (a: { idAula: string; limit: number }) => Promise<{ content: { text: string }[] }>;
const pedir = async (limit: number): Promise<string[]> =>
  JSON.parse((await tool({ idAula: '1', limit })).content[0]!.text).novedades.map((p: { texto: string }) => p.texto);

beforeEach(() => {
  cache.clear();
  lecturas = 0;
  const wc = {
    cursada: async () => ({ aulas: [{ idAula: '1', materia: 'MATERIA FICTICIA', links: { teams: 'https://teams.microsoft.com/l/team/x' } }] }),
    integrantes: async () => ({ docentes: [{ nombre: 'FICTICIA, DOCENTE', email: null }], otros: ['FICTICIO, ALUMNO'] }),
  };
  // Como Teams.novedades: recorta a la cantidad que le piden.
  const teams = { novedades: async (_url: string, limite: number) => { lecturas++; return canal.slice(0, limite); } };
  registerTeamsTools({ registerTool: (_n: string, _c: unknown, cb: typeof tool) => { tool = cb; } } as never, new Set(['teams.leer_novedades']) as never, wc as never, teams as never);
});

describe('teams_channel_news: cuántas novedades vuelven', () => {
  it('pedir 3 y después 10 trae 10, no las mismas 3', async () => {
    expect(await pedir(3)).toEqual(avisos(3));
    expect(await pedir(10)).toEqual(avisos(10));
  });
  it('pedir 10 y después 3 trae las 3 más nuevas', async () => {
    expect(await pedir(10)).toEqual(avisos(10));
    expect(await pedir(3)).toEqual(avisos(3));
  });
  it('la segunda consulta sale de la copia local: Teams se lee una sola vez', async () => {
    await pedir(3);
    await pedir(10);
    expect(lecturas).toBe(1);
  });
  it('una copia guardada por la versión anterior (recortada, bajo la clave vieja) no se usa', async () => {
    await cache.get('teams:1', TTL.corto, async () => [{ autor: 'Docente Ficticia', fecha: null, texto: 'copia vieja' }]);
    expect(await pedir(10)).toEqual(avisos(10));
    expect(lecturas).toBe(1);
  });
});
