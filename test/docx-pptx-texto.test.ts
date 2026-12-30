// El texto de un Word o un PowerPoint tiene que salir como se lee en la pantalla: Office parte una
// palabra en varios tramos cada vez que se corrige o cambia el formato. Documentos sintéticos.
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { leerDocumento } from '../src/sources/docs/leer.js';

const leerDocx = async (cuerpo: string) =>
  (await leerDocumento('tp.docx', zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${cuerpo}</w:body></w:document>`) }))).texto;
const leerPptx = async (cuerpo: string) =>
  (await leerDocumento('clase.pptx', zipSync({ 'ppt/slides/slide1.xml': strToU8(`<p:sld>${cuerpo}</p:sld>`) }))).texto;

const w = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const a = (t: string) => `<a:r><a:rPr lang="es-AR"/><a:t>${t}</a:t></a:r>`;
const wp = (...tramos: string[]) => `<w:p w:rsidR="00A1"><w:pPr><w:jc w:val="left"/></w:pPr>${tramos.join('')}</w:p>`;
const ap = (...tramos: string[]) => `<a:p>${tramos.join('')}</a:p>`;

describe('tramos de un mismo párrafo', () => {
  it('una fecha y una palabra repartidas en varios tramos salen enteras (docx)', async () => {
    expect(await leerDocx(wp(w('Entrega del par'), w('cial: 1'), w('5/12/2026')))).toBe('Entrega del parcial: 15/12/2026');
  });

  it('lo mismo en una diapositiva (pptx)', async () => {
    expect(await leerPptx(ap(a('Entrega del par'), a('cial: 1'), a('5/12')))).toBe('[Diapositiva 1] Entrega del parcial: 15/12');
  });

  it('el espacio que está en el documento se conserva, aunque venga en un tramo propio', async () => {
    expect(await leerDocx(wp(w('Trabajo'), w(' '), w('práctico '), w(' final')))).toBe('Trabajo práctico final');
  });

  it('un tramo vacío no corta la lectura', async () => {
    expect(await leerDocx(wp('<w:r><w:t/></w:r>', w('Uno'), '<w:r><w:t></w:t></w:r>', w('Dos')))).toBe('UnoDos');
  });
});

describe('símbolos', () => {
  it('salen como símbolos y no como entidades (docx y pptx)', async () => {
    expect(await leerDocx(wp(w('Si x &lt; 5 &amp;&amp; y &gt; 3')))).toBe('Si x < 5 && y > 3');
    expect(await leerPptx(ap(a('a &lt; b &amp; c &gt; d')))).toBe('[Diapositiva 1] a < b & c > d');
  });

  it('comillas y códigos numéricos también; lo ya escapado se convierte una sola vez', async () => {
    expect(await leerDocx(wp(w('&quot;s&#237;&quot; &apos;&#xF1;&apos; &#x1F600;')))).toBe('"sí" \'ñ\' 😀');
    expect(await leerDocx(wp(w('En HTML se escribe &amp;lt;')))).toBe('En HTML se escribe &lt;');
  });

  it('un código que no existe queda como está, sin romper la lectura', async () => {
    expect(await leerDocx(wp(w('a &#x110000; b &#9999999; c')))).toBe('a &#x110000; b &#9999999; c');
  });
});

describe('separadores', () => {
  it('dos párrafos salen en dos renglones (docx y pptx)', async () => {
    expect(await leerDocx(wp(w('Consigna 1')) + wp() + '<w:p/>' + wp(w('Consigna 2')))).toBe('Consigna 1\nConsigna 2');
    expect(await leerPptx(ap(a('Consigna 1')) + ap(a('Consigna 2')))).toBe('[Diapositiva 1] Consigna 1\nConsigna 2');
  });

  it('tabulación y salto manual no pegan las palabras de los costados', async () => {
    expect(await leerDocx(wp(w('Fecha'), '<w:r><w:tab/></w:r>', w('15/12')))).toBe('Fecha\t15/12');
    expect(await leerDocx(wp(w('Uno'), '<w:r><w:br/></w:r>', w('Dos'), '<w:r><w:br w:type="page"/></w:r>', w('Tres'), '<w:r><w:cr/></w:r>', w('Cuatro')))).toBe('Uno\nDos\nTres\nCuatro');
    expect(await leerPptx(ap(a('Uno'), '<a:br><a:rPr lang="es-AR"/></a:br>', a('Dos\tTres')))).toBe('[Diapositiva 1] Uno\nDos\tTres');
  });

  it('el guion de no separación sale como guion', async () => {
    expect(await leerDocx(wp(w('15'), '<w:r><w:noBreakHyphen/></w:r>', w('12')))).toBe('15-12');
  });

  it('las tabulaciones definidas en el formato del párrafo no son texto', async () => {
    const formato = '<w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/><w:tab w:val="left" w:pos="1440"/></w:tabs></w:pPr>';
    expect(await leerDocx(`${wp(w('Uno'))}<w:p>${formato}${w('Dos')}</w:p>`)).toBe('Uno\nDos');
  });

  it('un cuadro de texto en el medio de un párrafo no se pega con él', async () => {
    expect(await leerDocx(wp(w('Antes'), `<w:r><w:pict><w:txbxContent>${wp(w('Cuadro'))}</w:txbxContent></w:pict></w:r>`, w('Después')))).toBe('Antes\nCuadro\nDespués');
  });
});

describe('tablas', () => {
  const celda = (...parrafos: string[]) => `<w:tc><w:tcPr/>${parrafos.join('')}</w:tc>`;
  const fila = (...celdas: string[]) => `<w:tr>${celdas.join('')}</w:tr>`;

  it('las celdas de una fila van en el mismo renglón, separadas por tabulación (docx y pptx)', async () => {
    const tabla = `<w:tbl>${fila(celda(wp(w('Parcial'))), celda(wp(w('15/12'))))}${fila(celda(wp(w('Final'))), celda(wp(w('20/12'))))}</w:tbl>`;
    expect(await leerDocx(wp(w('Fechas')) + tabla + wp(w('Fin')))).toBe('Fechas\nParcial\t15/12\nFinal\t20/12\nFin');
    const c = (t: string) => `<a:tc><a:txBody>${ap(a(t))}</a:txBody><a:tcPr/></a:tc>`;
    expect(await leerPptx(`<a:tbl><a:tr h="1">${c('Parcial')}${c('15/12')}</a:tr><a:tr h="1">${c('Final')}${c('20/12')}</a:tr></a:tbl>`)).toBe('[Diapositiva 1] Parcial\t15/12\nFinal\t20/12');
  });

  it('una celda vacía conserva su lugar: los datos no se corren de columna', async () => {
    const tabla = `<w:tbl>${fila(celda(wp(w('A'))), celda(wp()), celda(wp(), wp(w('C'))))}${fila(celda(wp()), celda(wp(w('B'))), celda(wp()))}</w:tbl>`;
    expect(await leerDocx(tabla + wp(w('Fin')))).toBe('A\t\tC\n\tB\nFin');
  });
});

describe('documentos rotos o armados a propósito', () => {
  // Chico comprimido y enorme abierto: si el recorrido no es lineal, el MCP queda trabado.
  it.each([
    ['docx', () => leerDocx(wp(w('Consigna')) + '<w:t'.repeat(100_000)), 'Consigna'],
    ['pptx', () => leerPptx(ap(a('Consigna')) + '<a:t'.repeat(100_000)), '[Diapositiva 1] Consigna'],
  ])('miles de etiquetas sin cerrar se recorren en tiempo lineal (%s, < 1 s)', async (_, leer, texto) => {
    const t0 = performance.now();
    expect(await leer()).toBe(texto);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
