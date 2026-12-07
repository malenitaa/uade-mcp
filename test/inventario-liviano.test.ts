import { describe, expect, it } from 'vitest';
// @ts-expect-error: módulo .mjs de scripts/, sin tipos
import { modoDeCorrida, encabezadosCondicionales, fechasDelSitemap, paginaSinCambios } from '../scripts/inventario-liviano.mjs';

describe('inventario liviano: cuándo va completo', () => {
  it('la primera semana del mes va completo, por si alguna fecha del servidor miente', () => {
    expect(modoDeCorrida('2027-01-04', [], true)).toBe('completo');
    expect(modoDeCorrida('2027-01-07', [], true)).toBe('completo');
  });
  it('el resto del mes va liviano si hay una corrida anterior completa', () => {
    expect(modoDeCorrida('2026-12-14', [], true)).toBe('liviano');
  });
  it('--liviano lo fuerza (para probarlo), salvo que no haya corrida anterior', () => {
    expect(modoDeCorrida('2027-01-04', ['--liviano'], true)).toBe('liviano');
    expect(modoDeCorrida('2027-01-04', ['--liviano'], false)).toBe('completo');
  });
  it('sin corrida anterior, o con --completo, va completo', () => {
    expect(modoDeCorrida('2026-12-14', [], false)).toBe('completo');
    expect(modoDeCorrida('2026-12-14', ['--completo'], true)).toBe('completo');
  });
});

describe('inventario liviano: preguntarle al servidor si un archivo cambió', () => {
  it('manda la huella (ETag) y la fecha de la corrida anterior', () => {
    expect(encabezadosCondicionales({ etag: '"f88:1b8b"', modificado: 'Thu, 03 Dec 2026 18:40:07 GMT' })).toEqual({ 'if-none-match': '"f88:1b8b"', 'if-modified-since': 'Thu, 03 Dec 2026 18:40:07 GMT' });
    expect(encabezadosCondicionales({ etag: null, modificado: 'Thu, 03 Dec 2026 18:40:07 GMT' })).toEqual({ 'if-modified-since': 'Thu, 03 Dec 2026 18:40:07 GMT' });
  });
  it('sin datos de la corrida anterior (o en modo completo) no pregunta: lo baja', () => {
    expect(encabezadosCondicionales(undefined)).toEqual({});
    expect(encabezadosCondicionales({ etag: null, modificado: null })).toEqual({});
  });
});

describe('inventario liviano: páginas del sitio oficial', () => {
  const xml = `<urlset><url><loc>https://www.uade.edu.ar/uade-faqs/</loc><lastmod>2026-11-13</lastmod></url>
<url><loc> https://www.uade.edu.ar/ </loc><lastmod>2026-12-07</lastmod></url><url><loc>https://www.uade.edu.ar/sin-fecha/</loc></url></urlset>`;
  it('lee la fecha de cada página del sitemap', () => {
    expect(fechasDelSitemap(xml)).toEqual(new Map([['https://www.uade.edu.ar/uade-faqs/', '2026-11-13'], ['https://www.uade.edu.ar/', '2026-12-07']]));
  });
  it('se saltea solo si la corrida anterior la vio con la misma fecha', () => {
    expect(paginaSinCambios({ lastmod: '2026-11-13', huella: {} }, '2026-11-13')).toBe(true);
    expect(paginaSinCambios({ lastmod: '2026-11-13', huella: {} }, '2026-12-01')).toBe(false);
    expect(paginaSinCambios({ lastmod: null, huella: {} }, '2026-11-13')).toBe(false);
    expect(paginaSinCambios(undefined, '2026-11-13')).toBe(false);
    expect(paginaSinCambios({ lastmod: '2026-11-13', huella: {} }, undefined)).toBe(false);
  });
});
