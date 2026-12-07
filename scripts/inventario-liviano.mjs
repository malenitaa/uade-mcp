// Corrida liviana del inventario: no vuelve a bajar lo que el servidor dice que no cambió.
// - PDFs y documentos públicos (dre, www.uade.edu.ar): se piden con la huella (ETag) y la fecha de la
//   corrida anterior; si el servidor contesta 304, se reusa lo medido la otra vez.
// - Páginas del sitio oficial: se saltean si el sitemap les da la misma fecha que la corrida anterior.
// - WebCampus no da ninguna de las dos señales: se recorre siempre (ahí aparecen las novedades).
// La primera semana de cada mes va completo, por si alguna fecha del servidor miente. --completo y
// --liviano fuerzan uno u otro.
// Lo prueba test/inventario-liviano.test.ts.

export function modoDeCorrida(fecha, args, hayAnterior) {
  if (args.includes('--completo') || !hayAnterior) return 'completo';
  if (args.includes('--liviano')) return 'liviano';
  return Number(fecha.slice(8, 10)) <= 7 ? 'completo' : 'liviano';
}

export function encabezadosCondicionales(previo) {
  const h = {};
  if (previo?.etag) h['if-none-match'] = previo.etag;
  if (previo?.modificado) h['if-modified-since'] = previo.modificado;
  return h;
}

export function fechasDelSitemap(xml) {
  const fechas = new Map();
  for (const m of xml.matchAll(/<url>\s*<loc>\s*([^<\s]+)\s*<\/loc>\s*<lastmod>\s*([^<\s]+)\s*<\/lastmod>/g)) fechas.set(m[1], m[2]);
  return fechas;
}

export function paginaSinCambios(previo, lastmod) {
  return Boolean(previo?.huella && previo.lastmod && lastmod && previo.lastmod === lastmod);
}
