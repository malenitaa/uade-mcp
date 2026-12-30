import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { assertXlsxRazonable, coincide, parseAdjuntoPrevios, parseLinksNovedades, parsePreviosXlsx, TOPES_EXCEL } from '../src/sources/webcampus/previos.js';

// Excel sintético con la misma forma que el de UADE: fila de título, encabezados, datos.
async function excelFicticio(): Promise<Uint8Array> {
  const t = (value: string) => ({ value });
  const data = [
    [t('EXÁMENES PREVIOS NOVIEMBRE-DICIEMBRE 2030 (programación sujeta a modificación)')],
    ['SEDE', 'CÓDIGO', 'MATERIA', 'FECHA', 'HORA', 'AULA', 'CLASE', 'DOCENTES'].map(t),
    [t('SEDE FICTICIA'), t('9.9.101'), t('MATERIA OFERTA UNO'), { value: new Date(Date.UTC(2030, 10, 30)), type: Date, format: 'dd/mm/yyyy' }, t('12:30 -'), t('A/C'), t('20001'), t('Docente, Ficticia; Ayudante, Otro')],
    [t('SEDE FICTICIA'), t('V9.9.102'), t('MATERIA OFERTA DOS'), t('03/12/2030'), t('18:30 - 21:30'), t('A/C'), t('20002'), t('A Confirmar')],
    [t('SEDE FICTICIA'), t('9.9.200'), t('OTRA MATERIA'), t('05/12/2030'), t('08:00'), t('A/C'), t('20003'), t('')],
  ];
  const buf: Buffer = await (writeXlsxFile(data as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer();
  return new Uint8Array(buf);
}

describe('exámenes previos', () => {
  it('lee el Excel: fecha, hora, docentes y "A Confirmar"', async () => {
    const ex = await parsePreviosXlsx(await excelFicticio());
    expect(ex).toEqual([
      { sede: 'SEDE FICTICIA', codigo: '9.9.101', materia: 'MATERIA OFERTA UNO', fecha: '2030-11-30', hora: '12:30', aula: 'A/C', clase: '20001', docentes: ['Docente, Ficticia', 'Ayudante, Otro'] },
      { sede: 'SEDE FICTICIA', codigo: 'V9.9.102', materia: 'MATERIA OFERTA DOS', fecha: '2030-12-03', hora: '18:30 - 21:30', aula: 'A/C', clase: '20002', docentes: [] },
      { sede: 'SEDE FICTICIA', codigo: '9.9.200', materia: 'OTRA MATERIA', fecha: '2030-12-05', hora: '08:00', aula: 'A/C', clase: '20003', docentes: [] },
    ]);
  });

  it('la hora cargada como celda de hora y no como texto sale igual (#148)', async () => {
    const t = (value: string) => ({ value });
    const buf: Buffer = await (writeXlsxFile([
      ['CÓDIGO', 'MATERIA', 'FECHA', 'HORA'].map(t),
      [t('9.9.101'), t('MATERIA UNO'), { value: new Date(Date.UTC(2030, 10, 30)), type: Date, format: 'dd/mm/yyyy' }, { value: 18.5 / 24, type: Number, format: 'hh:mm' }],
    ] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer();
    expect((await parsePreviosXlsx(new Uint8Array(buf)))[0]).toMatchObject({ fecha: '2030-11-30', hora: '18:30' });
  });

  it('filtra por código (con o sin prefijo V) o por nombre sin tildes', async () => {
    const ex = await parsePreviosXlsx(await excelFicticio());
    expect(ex.filter((e) => coincide(e, '9.9.102')).map((e) => e.clase)).toEqual(['20002']);
    expect(ex.filter((e) => coincide(e, 'oferta')).length).toBe(2);
    // por palabras, sin artículos ni orden
    const g = { sede: '', codigo: '3.4.131', materia: 'GESTIÓN DE PERSONAS EN ORGANIZACIONES DE TECNOLOGÍA', fecha: null, hora: null, aula: null, clase: null, docentes: [] };
    expect(coincide(g, 'gestion de las personas')).toBe(true);
    expect(coincide(g, 'personas tecnologia')).toBe(true);
    expect(coincide(g, 'gestion de proyectos')).toBe(false);
  });

  it.each(['A confirmar', 'A confirmar.', 'A CONFIRMAR.'])('"%s" no es un docente (#237)', async (docentes) => {
    const t = (value: string) => ({ value });
    const buf: Buffer = await (writeXlsxFile([
      ['CÓDIGO', 'MATERIA', 'FECHA', 'DOCENTES'].map(t),
      [t('9.9.101'), t('MATERIA UNO'), t('03/12/2030'), t(docentes)],
    ] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer();
    expect((await parsePreviosXlsx(new Uint8Array(buf)))[0]!.docentes).toEqual([]);
  });

  it.each([
    ['A confirmar', { fecha: null, fechaTexto: 'A confirmar' }],
    ['15/12/30', { fecha: null, fechaTexto: '15/12/30' }],
    ['15-12-2030', { fecha: null, fechaTexto: '15-12-2030' }],
    ['', { fecha: null, fechaTexto: undefined }], // vacía: no hay texto que mostrar
    ['03/12/2030', { fecha: '2030-12-03', fechaTexto: undefined }],
  ])('fecha escrita "%s": si no se entiende, queda lo que decía la celda (#148)', async (celda, esperado) => {
    const t = (value: string) => ({ value });
    const buf: Buffer = await (writeXlsxFile([
      ['CÓDIGO', 'MATERIA', 'FECHA'].map(t),
      [t('9.9.101'), t('MATERIA UNO'), t(celda)],
    ] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer();
    const [e] = await parsePreviosXlsx(new Uint8Array(buf));
    expect({ fecha: e!.fecha, fechaTexto: e!.fechaTexto }).toEqual(esperado);
  });

  it('encuentra la novedad y su adjunto, y rechaza rutas raras', () => {
    expect(parseLinksNovedades(readFileSync(new URL('./fixtures/webcampus/cursada.html', import.meta.url), 'utf8'))).toEqual([]);
    expect(parseLinksNovedades('<a href="MiContenido\\Novedades.aspx?Id=123&EsDC=False">x</a><a href="Novedades.aspx?Id=123">y</a>')).toEqual(['123']);
    expect(parseAdjuntoPrevios('<h3>Exámenes Previos (noviembre)</h3><a href="/DocsDownload/Novedades/1_1_previos.xlsx">Previos</a>')).toBe('/DocsDownload/Novedades/1_1_previos.xlsx');
    expect(parseAdjuntoPrevios('<h3>Feriados</h3><a href="/DocsDownload/Novedades/2_1_otro.pdf">x</a>')).toBeNull();
    expect(parseAdjuntoPrevios('<a href="/DocsDownload/../Login.aspx?previos.xlsx">Previos</a>')).toBeNull();
  });
});

describe('Excel sospechoso', () => {
  it('rechaza un zip que se descomprime a algo enorme o que no es un zip', async () => {
    const { zipSync } = await import('fflate');
    const { assertXlsxRazonable } = await import('../src/sources/webcampus/previos.js');
    const bomba = zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(70 * 1024 * 1024) }, { level: 9 });
    expect(bomba.length).toBeLessThan(1024 * 1024); // chico comprimido…
    expect(() => assertXlsxRazonable(bomba)).toThrow('sospechosamente grande'); // …enorme al abrirlo
    expect(() => assertXlsxRazonable(new Uint8Array([1, 2, 3]))).toThrow();
  });
});

describe('exámenes previos en más de una hoja', () => {
  const t = (value: string) => ({ value });
  const ENC = ['SEDE', 'CÓDIGO', 'MATERIA', 'FECHA', 'HORA', 'AULA', 'CLASE', 'DOCENTES'].map(t);
  const examen = (codigo: string, clase: string) => ['SEDE FICTICIA', codigo, `MATERIA ${codigo}`, '03/12/2030', '18:30', 'A/C', clase, ''].map(t);
  const excel = async (hojas: { sheet: string; data: unknown[][] }[]) =>
    new Uint8Array(await (writeXlsxFile(hojas as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());

  it('lee la tabla aunque esté en la segunda hoja', async () => {
    const ex = await parsePreviosXlsx(await excel([
      { sheet: 'Leer antes', data: [[t('Consultá las condiciones en tu sede')]] },
      { sheet: 'Previos', data: [ENC, examen('9.9.101', '20001')] },
    ]));
    expect(ex.map((e) => [e.codigo, e.fecha, e.clase])).toEqual([['9.9.101', '2030-12-03', '20001']]);
  });

  it('si hay tabla en varias hojas (una por sede), trae los exámenes de todas', async () => {
    const ex = await parsePreviosXlsx(await excel([
      { sheet: 'Monserrat', data: [ENC, examen('9.9.101', '20001')] },
      { sheet: 'Costa', data: [[t('EXÁMENES PREVIOS')], ENC, examen('9.9.102', '20002')] },
    ]));
    expect(ex.map((e) => e.clase)).toEqual(['20001', '20002']);
  });

  it('si ninguna hoja tiene la tabla, lo dice', async () => {
    const sinTabla = await excel([{ sheet: 'A', data: [[t('hola')]] }, { sheet: 'B', data: [[t('chau')]] }]);
    await expect(parsePreviosXlsx(sinTabla)).rejects.toThrow('no encontré MATERIA y FECHA');
  });
});

// Con topes bajos por parámetro: los de verdad están en TOPES_EXCEL.
describe('topes de lectura de Excel', () => {
  it('previos: si pasa el tope de texto, error claro y ningún examen a medias', async () => {
    const bytes = await excelFicticio();
    await expect(parsePreviosXlsx(bytes, { ...TOPES_EXCEL, texto: 200 })).rejects.toThrow('es más grande de lo que se puede leer entero');
    expect(await parsePreviosXlsx(bytes, { ...TOPES_EXCEL, texto: 2_000 })).toHaveLength(3);
  });

  it('las celdas y las hojas se cuentan sumando todo el archivo', async () => {
    const hoja = (sheet: string) => ({ sheet, data: Array.from({ length: 10 }, () => [{ value: 'a' }, { value: 'b' }]) });
    const bytes = new Uint8Array(await (writeXlsxFile([hoja('A'), hoja('B')] as never) as unknown as { toBuffer(): Promise<Buffer> }).toBuffer());
    // Cada hoja: 10 filas + 10 x 2 celdas.
    expect(() => assertXlsxRazonable(bytes, 'El Excel', { ...TOPES_EXCEL, celdas: 60 })).not.toThrow();
    expect(() => assertXlsxRazonable(bytes, 'El Excel', { ...TOPES_EXCEL, celdas: 59 })).toThrow('sospechosamente grande');
    expect(() => assertXlsxRazonable(bytes, 'El Excel', { ...TOPES_EXCEL, hojas: 1 })).toThrow('sospechosamente grande');
  });
});
