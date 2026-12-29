// Qué tool está corriendo, para que un error se pueda reportar con su nombre sin pasarlo a mano
// por cada handler. AsyncLocalStorage: dos tools en paralelo no se pisan.
import { AsyncLocalStorage } from 'node:async_hooks';

export const toolActual = new AsyncLocalStorage<string>();

// Los errores que la copia local tapó mientras corre una tool: se contesta con lo guardado, pero hay que
// contarlos igual. Los anota src/cache/cache.ts y los usa `run` (src/tools/common.ts).
export const erroresTapados = new AsyncLocalStorage<Error[]>();
