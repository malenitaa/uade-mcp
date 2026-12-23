// Lo que arma y publica el paquete no puede cambiar sin un commit en el repo: las acciones van
// fijadas por SHA (un tag se puede mover), npm con versión exacta, y no se publica un tag que
// apunte a un commit que no está en main. Los workflows se leen como texto.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '..', '.github', 'workflows');
const workflows = readdirSync(DIR).filter((f) => f.endsWith('.yml')).map((f) => ({ nombre: f, texto: readFileSync(join(DIR, f), 'utf8') }));
const lineas = (re: RegExp) => workflows.flatMap((w) => w.texto.split('\n').filter((l) => re.test(l)).map((l) => `${w.nombre}: ${l.trim()}`));

describe('workflows', () => {
  it('cada acción está fijada por un SHA de 40 caracteres', () => {
    const usos = lineas(/^\s*(-\s+)?uses:/);
    expect(usos.length).toBeGreaterThan(0);
    expect(usos.filter((l) => !/uses: [\w./-]+@[0-9a-f]{40}( |$)/.test(l))).toEqual([]);
  });

  it('npm se instala con versión exacta', () => {
    const instalaciones = lineas(/npm install -g npm@/);
    expect(instalaciones.length).toBeGreaterThan(0);
    expect(instalaciones.filter((l) => !/npm@\d+\.\d+\.\d+$/.test(l))).toEqual([]);
  });

  it('publicar.yml corta si el commit del tag no está en main, antes de instalar nada', () => {
    const { texto } = workflows.find((w) => w.nombre === 'publicar.yml')!;
    const chequeo = texto.indexOf('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    expect(chequeo).toBeGreaterThan(-1);
    expect(texto).toMatch(/fetch-depth: 0/); // sin el historial, origin/main no existe en el runner
    for (const paso of ['npm install -g', 'npm ci']) expect(chequeo).toBeLessThan(texto.indexOf(paso));
  });
});
