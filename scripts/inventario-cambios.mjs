// Compara dos corridas del inventario (~/.uade-mcp/inventario/<fecha>.json) y arma un resumen de lo
// que cambió en UADE: ítems nuevos (sobre todo los que el MCP todavía no clasifica), los que cambiaron
// (sitios nuevos enlazados, títulos nuevos, PDFs de otro tamaño, el MCP que pasa a leer mal) y los que
// ya no están. Lo usa scripts/inventario.mjs al terminar cada corrida. Solo trabaja con lo que el
// inventario ya guarda: estructura, nunca valores personales.

// Un banner se reconoce por su link, no por su número (cambian de posición en el carrusel). Las URLs
// van en minúsculas: los servidores de UADE no distinguen (Costa.pdf y costa.pdf son el mismo).
const clave = (i) => `${i.fuente}|${(i.url ?? '').toLowerCase()}|${/^Banner \d+$/.test(i.titulo) ? 'banner' : i.titulo.toLowerCase()}`;
// Diferencias de texto menores a esto no cuentan como cambio (fechas, contadores de la página).
const UMBRAL_TEXTO = 0.15;

function cambioDeTamano(antes, despues) {
  if (!antes || !despues) return antes !== despues;
  return Math.abs(despues - antes) / antes > UMBRAL_TEXTO;
}

function queCambio(a, b) {
  const que = [];
  if (a.mcp !== b.mcp) que.push(`el MCP pasó de "${a.mcp}" a "${b.mcp}"${b.motivo ? ` (${b.motivo})` : ''}`);
  const ha = a.huella ?? {};
  const hb = b.huella ?? {};
  for (const host of Object.keys(hb.linksPorHost ?? {})) if (!(host in (ha.linksPorHost ?? {}))) que.push(`enlaza a un sitio nuevo: ${host}`);
  for (const host of Object.keys(ha.linksPorHost ?? {})) if (!(host in (hb.linksPorHost ?? {}))) que.push(`ya no enlaza a ${host}`);
  const titulosAntes = new Set(ha.titulos ?? []);
  for (const t of hb.titulos ?? []) if (!titulosAntes.has(t)) que.push(`título nuevo: ${t}`);
  if (ha.banners !== undefined && hb.banners !== undefined && ha.banners !== hb.banners) que.push(`banners: ${ha.banners} → ${hb.banners}`);
  if ((ha.tablas?.length ?? 0) !== (hb.tablas?.length ?? 0)) que.push(`tablas: ${ha.tablas?.length ?? 0} → ${hb.tablas?.length ?? 0}`);
  if (cambioDeTamano(ha.caracteresTexto, hb.caracteresTexto)) que.push(`texto de la página: ${ha.caracteresTexto ?? 0} → ${hb.caracteresTexto ?? 0} caracteres`);
  const pa = a.pdf;
  const pb = b.pdf;
  if (pa && pb) {
    if (pa.paginas !== pb.paginas) que.push(`PDF: ${pa.paginas} → ${pb.paginas} páginas`);
    if (cambioDeTamano(pa.caracteres, pb.caracteres)) que.push(`texto: ${pa.caracteres} → ${pb.caracteres} caracteres`);
    if (pa.legible !== pb.legible) que.push(pb.legible ? 'el PDF ahora tiene texto legible' : 'el PDF dejó de tener texto legible');
  }
  return que;
}

export function compararInventarios(anterior, actual) {
  const previos = new Map(anterior.items.map((i) => [clave(i), i]));
  const ahora = new Map(actual.items.map((i) => [clave(i), i]));
  const nuevos = actual.items.filter((i) => !previos.has(clave(i)));
  const quitados = anterior.items.filter((i) => !ahora.has(clave(i)));
  const cambiados = [];
  const vistos = new Set();
  for (const b of actual.items) {
    const k = clave(b);
    const a = previos.get(k);
    if (!a || vistos.has(k)) continue;
    vistos.add(k);
    const que = queCambio(a, b);
    if (que.length) cambiados.push({ item: b, que });
  }
  return { nuevos, quitados, cambiados };
}

const fecha = (iso) => iso.split('-').reverse().join('/');
const donde = (i) => [i.grupo, i.titulo].filter(Boolean).join(' › ');
const destino = (i) => (i.url ? ` — ${i.url}` : i.host ? ` — ${i.host}` : '');

export function resumenCambios({ nuevos, quitados, cambiados }, metaAnterior, metaActual) {
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  let md = `# Novedades del inventario: ${fecha(metaAnterior.fecha)} → ${fecha(metaActual.fecha)}\n\n`;
  if (metaActual.errores?.length) {
    md += `⚠️ La corrida tuvo errores: lo que figura como "ya no está" puede ser de la corrida y no de UADE.\n${metaActual.errores.map((e) => `- ${e}`).join('\n')}\n\n`;
  }
  if (!nuevos.length && !quitados.length && !cambiados.length) return `${md}Sin cambios desde la corrida anterior.\n`;
  md += `${plural(nuevos.length, 'nuevo', 'nuevos')} · ${plural(cambiados.length, 'cambiado', 'cambiados')} · ${plural(quitados.length, 'que ya no está', 'que ya no están')}\n`;

  // Primero lo que necesita una decisión: ítems que el script no conoce o que el MCP no lee.
  const sinClasificar = nuevos.filter((i) => i.acceso === '?');
  const nuevosNoLee = nuevos.filter((i) => i.acceso !== '?' && i.mcp !== 'lee');
  const nuevosLee = nuevos.filter((i) => i.acceso !== '?' && i.mcp === 'lee');
  const seccion = (titulo, explicacion, lista, linea) => {
    if (!lista.length) return;
    md += `\n## ${titulo}\n\n${explicacion}\n\n${lista.map(linea).join('\n')}\n`;
  };
  seccion('Sin clasificar', 'Ítems nuevos del menú que el inventario no conoce (falta decidir si el MCP los lee).', sinClasificar, (i) => `- ${donde(i)}${destino(i)}`);
  seccion('Nuevos que el MCP no lee', 'Aparecieron y hoy no llegan al MCP.', nuevosNoLee, (i) => `- ${donde(i)} (${i.mcp}${i.motivo ? `: ${i.motivo}` : i.nota ? `: ${i.nota}` : ''})${destino(i)}`);
  seccion('Cambiaron', 'Lo que ya estaba y cambió desde la corrida anterior.', cambiados, ({ item, que }) => `- ${donde(item)}${destino(item)}\n${que.map((q) => `  - ${q}`).join('\n')}`);
  seccion('Nuevos que el MCP ya lee', 'Aparecieron y ya llegan por alguna tool.', nuevosLee, (i) => `- ${donde(i)}${i.tool ? ` (${i.tool})` : ''}${destino(i)}`);
  seccion('Ya no están', 'Estaban en la corrida anterior y no aparecieron en esta.', quitados, (i) => `- ${donde(i)}${destino(i)}`);
  return md;
}
