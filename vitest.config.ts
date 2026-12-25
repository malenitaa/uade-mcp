import { defineConfig } from 'vitest/config';

// Los tests son los de test/. experimentos/ es aparte (ver experimentos/README.md).
// El aviso de versión nueva va apagado en los tests, así ninguno le pregunta nada al registro de npm
// por accidente; lo prenden los que lo prueban, siempre contra un registro simulado.
// test/preparar.ts corre antes de cada archivo: llavero en memoria y carpeta de datos temporal.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], setupFiles: ['test/preparar.ts'], exclude: ['experimentos/**', 'node_modules/**', 'dist/**'], env: { UADE_MCP_AVISO_VERSION: '0' } },
});
