// Corre antes de cada archivo de test (setupFiles en vitest.config.ts). Deja a la suite lejos de los
// datos de quien la corre, aunque el test no se acuerde de simular nada:
// - el llavero es uno en memoria, vacío, y se pierde al terminar el archivo;
// - la carpeta de datos (config, copia local, perfil del navegador) es una temporal.
// Un test que necesita otra cosa (una sesión guardada, su propia carpeta) la sigue declarando en su
// archivo: su vi.mock y su UADE_MCP_HOME reemplazan a estos.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

process.env.UADE_MCP_HOME = mkdtempSync(join(tmpdir(), 'uade-mcp-test-'));

vi.mock('@napi-rs/keyring', () => {
  const guardado = new Map<string, string>();
  return {
    Entry: class {
      private readonly k: string;
      constructor(servicio: string, cuenta: string) { this.k = `${servicio}/${cuenta}`; }
      getPassword() { return guardado.get(this.k) ?? null; }
      setPassword(v: string) { guardado.set(this.k, v); }
      deletePassword() { return guardado.delete(this.k); }
    },
  };
});
