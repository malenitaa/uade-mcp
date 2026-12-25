// Los tests no llegan al llavero ni a la carpeta de datos de quien los corre. Este archivo no simula
// nada por su cuenta, a propósito: lo que ve es lo que le toca a cualquier test nuevo (test/preparar.ts).
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { expect, it } from 'vitest';
import { configDir } from '../src/auth/permissions.js';
import { deleteSession, loadSession, saveSession } from '../src/auth/store.js';

it('un test sin llavero propio usa uno en memoria, que arranca vacío', async () => {
  // El módulo de verdad trae más cosas que Entry. Si es el de verdad, se corta acá, antes de escribir.
  expect(Object.keys(await import('@napi-rs/keyring'))).toEqual(['Entry']);
  expect(loadSession('cuenta-de-prueba')).toBeNull();
  saveSession('cuenta-de-prueba', 'sesion=inventada');
  expect(loadSession('cuenta-de-prueba')?.cookie).toBe('sesion=inventada');
  expect(deleteSession('cuenta-de-prueba')).toBe(true);
  expect(loadSession('cuenta-de-prueba')).toBeNull();
});

it('la carpeta de datos es una temporal, nunca ~/.uade-mcp', () => {
  expect(configDir()).not.toBe(join(homedir(), '.uade-mcp'));
  expect(realpathSync(configDir()).startsWith(realpathSync(tmpdir()))).toBe(true);
});
