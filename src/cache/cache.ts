// Caché local cifrada: una copia de lo que ya se leyó de UADE, para no volver a pedirlo en cada
// pregunta. No es telemetría: nunca sale de la compu. Se guarda en <config>/cache.enc cifrado con
// AES-256-GCM; la clave vive en el llavero. `logout` borra el archivo y la clave.
// Se desactiva con UADE_MCP_CACHE=0.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Entry } from '@napi-rs/keyring';
import { configDir } from '../auth/permissions.js';
import { alTaparError } from '../report/contexto.js';
import { ArchivoDanadoError } from '../sources/docs/danado.js';

const HORA = 60 * 60 * 1000;
export const TTL = {
  corto: 3 * HORA, // notas, asistencia, cuenta corriente, ventanas de inscripción
  medio: 12 * HORA, // planificación, oferta, exámenes previos
  dia: 24 * HORA, // cursos, docentes, historial
  semana: 7 * 24 * HORA, // calendario, secciones (PDFs)
  mes: 30 * 24 * HORA, // programas de materias (cambian una vez por cuatrimestre, como mucho)
  fallo: 10 * 60 * 1000, // una lectura con alguna parte que falló: se reintenta pronto (ttlDe)
} as const;

interface Item {
  at: number;
  ttl: number;
  value: unknown;
}

export interface KeyStore {
  get(): Buffer | null;
  set(k: Buffer): void;
  delete(): void;
}

// Dos lecturas del llavero dan la misma clave (o las dos dicen que no hay). Si alguna no contestó, no.
const mismaClave = (a: Buffer | null | undefined, b: Buffer | null | undefined): boolean =>
  a !== undefined && b !== undefined && (a === null || b === null ? a === b : a.equals(b));

// Por qué no se pudo refrescar. `delMcp`: UADE contestó y lo que falló es leerlo, así que hay algo para
// arreglar acá. Una demora o un corte no son un TypeError: safeFetch los traduce y les deja solo el nombre.
// "UADE no respondió" va solo si no respondió: si contestó otra cosa, esperar a que vuelva no lo arregla.
function motivoDe(err: unknown): { motivo: string; delMcp: boolean } {
  const e = err instanceof Error ? err : new Error();
  if (e.name === 'SessionExpiredError' || e.name === 'TeamsLoginError') return { motivo: 'sesión vencida', delMcp: false };
  if (e.name === 'PageChangedError') return { motivo: 'UADE cambió la página y el MCP todavía no la sabe leer', delMcp: true };
  if (e.name === 'NoProcesadoError') return { motivo: 'WebCampus no pudo procesar el pedido', delMcp: false };
  if ([TypeError, ReferenceError, RangeError, SyntaxError, ArchivoDanadoError].some((T) => e instanceof T)) return { motivo: 'el MCP no pudo leer la respuesta', delMcp: true };
  // El mensaje entero no se muestra: puede traer texto de PIA o una ruta de esta compu (ver conMotivo).
  const propio = (e as { motivo?: string }).motivo;
  if (propio) return { motivo: propio, delMcp: false };
  const estado = /^[\w. ]+ respondió (\d{3})(?= para |$)/.exec(e.message)?.[1]; // EstadoHttpError y los que arman el mismo texto
  if (estado?.startsWith('5') || ['TimeoutError', 'TypeError'].includes(e.name) || /^page\.goto: net::ERR_/.test(e.message)) return { motivo: 'UADE no respondió', delMcp: false };
  if (estado) return { motivo: `UADE contestó con un error (${estado})`, delMcp: false };
  if (e.name === 'PolicyError') return { motivo: e.message === 'respuesta demasiado grande' ? 'la respuesta es más grande de lo que el MCP puede leer' : 'el MCP no permite ese pedido', delMcp: false };
  return { motivo: 'hubo una falla que el MCP no reconoce', delMcp: false };
}

const keychainKey: KeyStore = {
  get: () => {
    const v = new Entry('uade-mcp', 'cache-key').getPassword();
    return v ? Buffer.from(v, 'base64') : null;
  },
  set: (k) => new Entry('uade-mcp', 'cache-key').setPassword(k.toString('base64')),
  delete: () => void new Entry('uade-mcp', 'cache-key').deletePassword(),
};

export class Cache {
  private data: Record<string, Item> | null = null;
  // La clave con la que se cargó o se guardó `data` (null: todavía no hay clave). Si la del llavero
  // deja de ser esa, alguien corrió `logout` en otro proceso: lo que hay en memoria ya no vale.
  private clave: Buffer | null = null;

  constructor(
    private readonly file = join(configDir(), 'cache.enc'),
    private readonly keys: KeyStore = keychainKey,
    private readonly enabled = process.env.UADE_MCP_CACHE !== '0',
    private readonly now: () => number = Date.now,
  ) {}

  private key(): Buffer {
    let k = this.keys.get();
    if (!k || k.length !== 32) {
      k = randomBytes(32);
      this.keys.set(k);
    }
    return k;
  }

  // La clave que hay ahora en el llavero, sin crear una. `undefined`: el llavero no contestó.
  private claveActual(): Buffer | null | undefined {
    try {
      const k = this.keys.get();
      return k && k.length === 32 ? k : null;
    } catch {
      return undefined;
    }
  }


  private load(): Record<string, Item> {
    const actual = this.claveActual();
    if (this.data && mismaClave(actual, this.clave)) return this.data;
    this.data = null;
    this.clave = actual ?? null;
    try {
      const raw = readFileSync(this.file);
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const d = createDecipheriv('aes-256-gcm', (this.clave = this.key()), iv);
      d.setAuthTag(tag);
      this.data = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
    } catch {
      this.data = {}; // no existe, se cambió la clave o está corrupto: se empieza de cero
    }
    return this.data!;
  }

  private save(): void {
    const iv = randomBytes(12);
    // Se cifra con la clave con la que se cargó, sin releer el llavero: un logout justo acá no debe
    // reescribir la copia con una clave nueva.
    const c = createCipheriv('aes-256-gcm', (this.clave ??= this.key()), iv);
    const body = Buffer.concat([c.update(JSON.stringify(this.data ?? {}), 'utf8'), c.final()]);
    mkdirSync(join(this.file, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  // Devuelve lo guardado si no venció; si no, lo pide, lo guarda y lo devuelve. `actualizado` es la
  // hora en que se leyó de UADE (ISO), para que la respuesta diga qué tan fresco es. `ttlDe` deja
  // guardar por menos tiempo según lo que salió (una respuesta con partes que fallaron, por ejemplo)
  // y la hora en que se leyó (las ventanas de inscripción valen hasta la próxima apertura o cierre).
  async get<T>(key: string, ttl: number, fn: () => Promise<T>, ttlDe?: (value: T, at: number) => number): Promise<{ value: T; actualizado: string }> {
    if (this.enabled) {
      const hit = this.load()[key];
      if (hit && this.now() - hit.at < (ttlDe ? Math.min(hit.ttl, ttlDe(hit.value as T, hit.at)) : hit.ttl)) return { value: hit.value as T, actualizado: new Date(hit.at).toISOString() };
    }
    // La clave con la que se pide. Si todavía no hay ninguna se crea acá, antes de pedir: así un
    // logout que ocurra mientras tanto se nota igual.
    let claveAlPedir = this.enabled ? this.claveActual() : undefined;
    if (claveAlPedir === null) {
      try {
        claveAlPedir = this.key();
      } catch {
        claveAlPedir = undefined; // el llavero no deja guardar: se responde sin copia
      }
    }
    let value: T;
    try {
      value = await fn();
    } catch (err) {
      // Si no se puede refrescar (sesión vencida, UADE caída, una página que cambió) pero hay una copia
      // vieja, se devuelve esa y se avisa en `actualizado` por qué. Mejor una respuesta fechada que ninguna.
      const viejo = this.enabled ? this.load()[key] : undefined;
      if (!viejo) throw err;
      const { motivo, delMcp } = motivoDe(err);
      const leida = new Date(viejo.at).toISOString();
      // Siempre: quien usa la copia sin mostrar su `actualizado` no diría que es vieja.
      alTaparError.getStore()?.({ err: err as Error, motivo, delMcp, leida });
      return { value: viejo.value as T, actualizado: `${leida} (copia guardada, no se pudo actualizar: ${motivo})` };
    }
    const at = this.now();
    // Si mientras se pedía alguien borró o cambió la clave (logout), esto es de la sesión anterior:
    // se devuelve a quien lo pidió, pero no se guarda.
    const datos = this.enabled && claveAlPedir ? this.load() : null;
    if (datos && mismaClave(claveAlPedir, this.clave)) {
      datos[key] = { at, ttl: ttlDe ? Math.min(ttl, ttlDe(value, at)) : ttl, value };
      // Lo vencido se conserva hasta 30 días como copia de respaldo; después se descarta.
      for (const [k, v] of Object.entries(datos)) if (at - v.at >= v.ttl + 30 * 24 * HORA) delete datos[k];
      this.save();
    }
    return { value, actualizado: new Date(at).toISOString() };
  }

  // Lo que empieza con "mcp:" es estado del propio MCP (cuándo preguntó por una versión nueva), no
  // datos de UADE: refrescar no lo toca; `destroy` (logout) sí.
  // Vence lo guardado en vez de borrarlo: la próxima consulta lo relee y, si no puede, `get` lo usa de respaldo.
  clear(prefix?: string): number {
    const d = this.load();
    const ahora = this.now();
    const keys = Object.keys(d).filter((k) => (prefix ? k.startsWith(prefix) : !k.startsWith('mcp:')));
    for (const k of keys) d[k]!.ttl = Math.min(d[k]!.ttl, ahora - d[k]!.at);
    if (this.enabled) this.save();
    return keys.length;
  }

  // Borra el archivo y la clave (logout).
  destroy(): void {
    rmSync(this.file, { force: true });
    try {
      this.keys.delete();
    } catch {
      /* no había clave */
    }
    this.data = null;
    this.clave = null;
  }
}

export const cache = new Cache();
