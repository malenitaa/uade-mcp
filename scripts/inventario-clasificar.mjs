// Reglas de clasificación del inventario que se pueden probar sin red (test/inventario-clasificar.test.ts).

// Un PDF sin texto legible: el MCP lo manda como imágenes de sus páginas (textoOImagenes) cuando
// puede dibujarlo; solo es "lee mal" si tampoco eso se puede. Devuelve null si no hay nada que corregir.
export function estadoPdf(pdf) {
  if (!pdf || pdf.legible !== false) return null;
  if (pdf.comoImagen) return { mcp: 'lee', motivo: 'sin texto legible: va como imagen' };
  return { mcp: 'mal', motivo: `${pdf.escaneado ? 'PDF escaneado' : 'PDF sin texto legible'} que no se puede mandar como imagen` };
}

// Sitios que leen las tools del MCP con la sesión de la persona.
const PROPIOS = new Set(['www.webcampus.uade.edu.ar', 'inscripciones.uade.edu.ar']);
const DRE = new Set(['dre.uade.edu.ar', 'www.dre.uade.edu.ar']);
// El sitio oficial: lo lee uade_website, sin sesión.
const SITIO = 'www.uade.edu.ar';

// A dónde lleva un link que no es de WebCampus ni un PDF: un sitio propio (aunque venga por http),
// el sitio oficial, un documento Office de dre (formularios e instructivos de becas) o un sitio externo.
export function destinoDeEnlace(u) {
  if (PROPIOS.has(u.hostname) || u.hostname === SITIO) {
    const https = new URL(u.href);
    https.protocol = 'https:';
    return { tipo: PROPIOS.has(u.hostname) ? 'propio' : 'sitio', url: https.href };
  }
  if (DRE.has(u.hostname) && /\.(docx?|xlsx?)$/i.test(u.pathname)) return { tipo: 'office', url: u.href };
  return { tipo: 'externo', url: u.href };
}
