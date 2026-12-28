// Un apunte se encuentra aunque la tilde no coincida (#96): escrito sin tilde, o con la tilde guardada
// como un carácter aparte de la letra (así la puede guardar una Mac: se ve igual, son otros bytes).
// Al abrirlo y al guardarlo. Sin red: todo sintético.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { levantar, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);
// Guardar escribe en Downloads: la carpeta personal es una temporal.
const casa = vi.hoisted(() => ({ dir: '' }));
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>();
  return { ...os, homedir: () => casa.dir || os.homedir() };
});

const RAIZ = '/sites/Section_1/Materiales de clase';
const SEPARADA = 'Práctica 1.txt'.normalize('NFD');
const JUNTA = 'Práctica 1.txt'.normalize('NFC');
let archivos: string[];
let s: Simulada;
beforeAll(async () => {
  casa.dir = mkdtempSync(join(tmpdir(), 'uade-mcp-casa-'));
  s = await levantar((u) => {
    if (u.hostname !== 'uadeeduar.sharepoint.com') return undefined;
    const p = decodeURIComponent(u.pathname);
    if (p.endsWith('/Folders')) return Response.json({ value: [] });
    if (p.endsWith('/Files')) return Response.json({ value: archivos.map((Name) => ({ Name, ServerRelativeUrl: `${RAIZ}/${Name}`, Length: '20' })) });
    const pedido = archivos.find((n) => p.includes(`/${n}'`)); // compara bytes: el nombre normalizado no abre nada
    return pedido ? new Response(`contenido de ${archivos.indexOf(pedido)}`) : undefined;
  });
});
afterAll(() => s.cerrar());
beforeEach(async () => {
  (await import('../src/cache/cache.js')).cache.clear();
  s.pedidos.length = 0;
});

const leer = (read: string) => s.llamar('webcampus_course_materials', { idAula: '900001', read });
const guardar = (file: string) => s.llamar('webcampus_save_material', { idAula: '900001', file });
const descarga = () => decodeURIComponent(s.pedidos.find((p) => p.includes('/$value'))!);

describe('un apunte con tilde', () => {
  it.each([['junta', JUNTA], ['separada', SEPARADA]])('con la tilde guardada %s, lo abren "practica 1" y el nombre como se ve en la lista', async (_c, nombre) => {
    archivos = [nombre];
    for (const read of ['practica 1', 'PRÁCTICA 1', JUNTA, SEPARADA]) {
      const r = await leer(read);
      expect(r.isError, read).toBe(false);
      expect(r.data.texto, read).toContain('contenido de 0');
    }
  });

  it.each([[['Practica 1.txt', JUNTA]], [[JUNTA, 'Practica 1.txt']], [['Practica 1.txt', SEPARADA]]])('si están %j, cada nombre abre el suyo, con y sin la extensión', async (lista) => {
    archivos = lista;
    for (const nombre of lista) {
      for (const read of [nombre, nombre.replace('.txt', ''), nombre.normalize('NFC')]) expect((await leer(read)).data.archivo, read).toBe(nombre);
    }
  });

  it.each(['practica 1', JUNTA])('webcampus_save_material con "%s" guarda el mismo archivo', async (file) => {
    archivos = ['otra cosa.txt', SEPARADA];
    const r = await guardar(file);
    expect(r.isError).toBe(false);
    expect(r.data.archivo).toBe(SEPARADA);
    expect(readFileSync(r.data.guardado.replace('Lo guardé en ', ''), 'utf8')).toBe('contenido de 1');
  });

  it('a SharePoint se le pide el nombre original, no el normalizado', async () => {
    archivos = [SEPARADA];
    await leer('practica 1');
    expect(descarga()).toContain(`${RAIZ}/${SEPARADA}'`);
    s.pedidos.length = 0;
    await guardar('practica 1');
    expect(descarga()).toContain(`${RAIZ}/${SEPARADA}'`);
  });
});
