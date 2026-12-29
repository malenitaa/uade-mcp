// Sesiones guardadas en el llavero del sistema (Llavero de macOS, Credential Manager, libsecret).
// Nunca en archivos planos. Solo se guardan cookies de sesión, nunca la contraseña.
import { Entry } from '@napi-rs/keyring';

const SERVICE = 'uade-mcp';

export interface StoredSession {
  cookie: string; // header Cookie listo para mandar
  savedAt: string; // ISO
}

function entry(account: string): Entry {
  return new Entry(SERVICE, account);
}

// Lo último que este proceso leyó o guardó de cada cuenta, y un número que cambia con cada sesión distinta.
// Sirve para saber, al terminar algo que tardó, si la sesión sigue siendo la misma: las cookies que suma
// este proceso no la cambian; un logout, otro inicio de sesión u otro programa, sí.
const vistas = new Map<string, { cookie: string | null; sesion: number }>();
function anotar(account: string, cookie: string | null, misma = false): number {
  const v = vistas.get(account);
  const sesion = v ? (misma || v.cookie === cookie ? v.sesion : v.sesion + 1) : 0;
  vistas.set(account, { cookie, sesion });
  return sesion;
}
export function sesionActual(account: string): number {
  return anotar(account, loadSession(account)?.cookie ?? null);
}

export function loadSession(account: string): StoredSession | null {
  const s = leer(account);
  anotar(account, s?.cookie ?? null);
  return s;
}

function leer(account: string): StoredSession | null {
  const raw = entry(account).getPassword();
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as StoredSession;
    return typeof s.cookie === 'string' ? s : null;
  } catch {
    return null;
  }
}

// Un inicio de sesión: es otra sesión, aunque hubiera una. Devuelve su número (ver `sesionActual`).
export function saveSession(account: string, cookie: string): number {
  guardar(account, cookie);
  return anotar(account, cookie);
}

function guardar(account: string, cookie: string): void {
  entry(account).setPassword(JSON.stringify({ cookie, savedAt: new Date().toISOString() } satisfies StoredSession));
}

// Las cookies que el sitio agregó o cambió en la misma sesión.
export function updateSession(account: string, cookie: string): void {
  guardar(account, cookie);
  anotar(account, cookie, true);
}

export function deleteSession(account: string): boolean {
  return entry(account).deletePassword();
}
