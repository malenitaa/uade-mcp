// docs/DISENO.md es público y la gente copia de ahí: lo que muestra tiene que existir en el código.
// Se compara el ejemplo de config, las tools que nombra y la allowlist contra src/.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadGranted } from '../src/auth/permissions.js';
import { ALLOWED_HOSTS } from '../src/net/policy.js';

const RAIZ = join(import.meta.dirname, '..');
const doc = readFileSync(join(RAIZ, 'docs', 'DISENO.md'), 'utf8');
const TOOL = /\b(?:webcampus|pia|uade|teams|mail|email|planuade)_[a-z_]+\b/g;

describe('docs/DISENO.md', () => {
  const home = process.env.UADE_MCP_HOME;
  afterEach(() => {
    if (home === undefined) delete process.env.UADE_MCP_HOME;
    else process.env.UADE_MCP_HOME = home;
  });

  it('el ejemplo de config.json se puede cargar tal cual', async () => {
    const ejemplo = /config\.json[^\n]*\n+```json\n([\s\S]*?)\n```/.exec(doc)?.[1];
    expect(ejemplo, 'falta el bloque ```json después de nombrar config.json').toBeTruthy();
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    process.env.UADE_MCP_HOME = dir;
    writeFileSync(join(dir, 'config.json'), ejemplo!);
    expect((await loadGranted()).size).toBeGreaterThan(0);
    expect(doc).not.toContain('allowWrites'); // clave del diseño inicial: el código la rechaza
  });

  it('toda tool que nombra existe, o la línea dice que no está implementada o que se sacó', () => {
    const dir = join(RAIZ, 'src', 'tools');
    const existentes = new Set(readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').match(TOOL) ?? []));
    const faltan = doc.split('\n')
      .filter((l) => !/no implementad|se sacó/.test(l))
      .flatMap((l) => l.match(TOOL) ?? [])
      .filter((t) => !existentes.has(t));
    expect([...new Set(faltan)]).toEqual([]);
  });

  it('la allowlist del documento nombra todos los hosts del código', () => {
    const bloque = /## 4\. Allowlist de red\n+```\n([\s\S]*?)\n```/.exec(doc)?.[1] ?? '';
    expect([...ALLOWED_HOSTS].filter((h) => !bloque.includes(h))).toEqual([]);
  });
});
