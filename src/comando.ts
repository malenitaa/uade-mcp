// Cómo escribe la persona un comando del MCP en SU terminal, según cómo se arrancó: con npx no hay
// ningún `uade-mcp` instalado, y desde una carpeta hay que dar la ruta. `_npx` se mira primero: en
// Windows npx corre dist\index.js dentro de su carpeta temporal, y esa ruta no sirve para sugerirla.
export function comando(args: string, entry: string | undefined = process.argv[1]): string {
  if (entry && /[\\/]_npx[\\/]/.test(entry)) return `npx -y uade-mcp ${args}`;
  if (entry && /[\\/]dist[\\/]index\.js$/.test(entry)) return `node "${entry}" ${args}`;
  return `uade-mcp ${args}`;
}
