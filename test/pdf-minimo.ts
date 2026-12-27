// PDFs mínimos y sintéticos para los tests (sin datos de nadie).
// PDF de una página con el contenido dado y, opcional, una imagen XObject; con su tabla xref.
export function pdfMinimo(contenido: string, imagen?: Buffer, link?: string): Uint8Array {
  const objs: Buffer[] = [
    Buffer.from('<</Type/Catalog/Pages 2 0 R>>'),
    Buffer.from('<</Type/Pages/Kids[3 0 R]/Count 1>>'),
    Buffer.from(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R${imagen ? '/Resources<</XObject<</Im1 5 0 R>>>>' : ''}${link ? `/Annots[${imagen ? 6 : 5} 0 R]` : ''}>>`),
    Buffer.concat([Buffer.from(`<</Length ${contenido.length}>>\nstream\n`), Buffer.from(contenido, 'latin1'), Buffer.from('\nendstream')]),
  ];
  if (imagen) objs.push(Buffer.concat([Buffer.from(`<</Type/XObject/Subtype/Image/Width 300/Height 300/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${imagen.length}>>\nstream\n`), imagen, Buffer.from('\nendstream')]));
  // Opcional: un link (anotación URI) en la página, como los índices de UADE que enlazan otros PDFs.
  if (link) objs.push(Buffer.from(`<</Type/Annot/Subtype/Link/Rect[0 0 100 100]/A<</S/URI/URI(${link})>>>>`));
  const partes: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let pos = partes[0]!.length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    offsets.push(pos);
    pos += b.length;
    partes.push(b);
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  partes.push(Buffer.from(`${xref}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${pos}\n%%EOF`));
  return new Uint8Array(Buffer.concat(partes));
}

// PDF válido de `paginas` páginas en blanco, para probar el tope de páginas.
export function pdfDePaginas(paginas: number): Uint8Array {
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Kids[${Array.from({ length: paginas }, (_, i) => `${i + 3} 0 R`).join(' ')}]/Count ${paginas}>>`,
    ...Array.from({ length: paginas }, () => '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>'),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => { const en = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return en; });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return new Uint8Array(Buffer.from(`${pdf}${xref}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${pdf.length}\n%%EOF`));
}
