// Los comandos que el MCP sugiere tienen que existir en la terminal de quien los lee, según cómo lo
// arrancó (#107). Se miran los mensajes reales, con la ruta de arranque (process.argv[1]) simulada.
import { afterEach, describe, expect, it, vi } from 'vitest';

const NPX = '/Users/x/.npm/_npx/0123abcd/node_modules/.bin/uade-mcp';
// En Windows, npx no arranca un link: corre el archivo del paquete, dentro de la carpeta temporal.
const NPX_WINDOWS = 'C:\\Users\\x\\AppData\\Local\\npm-cache\\_npx\\0123abcd\\node_modules\\uade-mcp\\dist\\index.js';
const GLOBAL = '/usr/local/bin/uade-mcp';
const CODIGO = '/Users/x/uade-mcp/dist/index.js';

const argv1 = process.argv[1];
afterEach(() => {
  process.argv[1] = argv1!;
  vi.restoreAllMocks();
});

// El arranque no cambia mientras corre el servidor: cada caso carga los módulos de nuevo.
async function mensajes(entry: string) {
  process.argv[1] = entry;
  vi.resetModules();
  const { SessionExpiredError } = await import('../src/net/session.js');
  const { PermissionError } = await import('../src/auth/permissions.js');
  const { NavegadorFaltante } = await import('../src/net/browser.js');
  const { descripcionDescarga } = await import('../src/net/descargar-navegador.js');
  const { TeamsLoginError } = await import('../src/sources/teams/index.js');
  const { SHAREPOINT, SharePointClient } = await import('../src/sources/sharepoint/index.js');
  // Con la sesión vencida, SharePoint contesta una página en vez del PDF.
  const url = new URL('/sites/ArchivosAranceles/aranceles.pdf', SHAREPOINT);
  vi.spyOn(SharePointClient.prototype, 'get').mockResolvedValue({ html: '', url, bytes: new Uint8Array() });
  return {
    sesion: new SessionExpiredError('WebCampus').message,
    permiso: new PermissionError('pia.carrito').message,
    navegador: new NavegadorFaltante().message,
    descarga: descripcionDescarga(),
    teams: new TeamsLoginError().message,
    sharepoint: await new SharePointClient().descargar(url.href).then(() => '', (e: Error) => e.message),
  };
}

describe('comandos sugeridos según cómo se arrancó el MCP', () => {
  it.each([
    ['con npx', NPX, 'npx -y uade-mcp'],
    ['con npx en Windows', NPX_WINDOWS, 'npx -y uade-mcp'],
    ['instalado global', GLOBAL, 'uade-mcp'],
    ['desde el código', CODIGO, `node "${CODIGO}"`],
  ])('%s', async (_, entry, base) => {
    const m = await mensajes(entry);
    expect.soft(m.sesion).toContain(`en una terminal: ${base} login)`);
    expect.soft(m.permiso.endsWith(`desde la terminal con: ${base} permitir pia.carrito`), m.permiso).toBe(true);
    expect.soft(m.navegador).toContain(`en una terminal: ${base} instalar-navegador;`);
    expect.soft(m.descarga).toContain(`Se borra con: ${base} borrar-navegador.`);
    expect.soft(m.teams).toContain(`en una terminal: ${base} login)`);
    expect.soft(m.sharepoint).toContain(`corré ${base} login)`);
  });

  it('`estado`, corrido con npx, también sugiere un comando que existe', async () => {
    process.argv[1] = NPX;
    vi.resetModules();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { runCli } = await import('../src/cli/index.js');
    await runCli(['estado']);
    const sugeridos = log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('Sin sesión'));
    expect(sugeridos).toHaveLength(3);
    for (const l of sugeridos) expect(l).toMatch(/Corré: npx -y uade-mcp login$/);
  });
});
