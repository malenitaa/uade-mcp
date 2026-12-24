// Con query se busca en el texto entero, no en el recorte que se muestra (#152): webcampus_section
// llega a lo que está pasado el carácter 8.000 y uade_academic_calendar a lo que está pasado el
// 20.000; sin query, el recorte se avisa. Sin red: todo sintético.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { levantar, type Simulada } from './etapas/uade-simulada.js';
vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

// Página larga, como una normativa: el dato está en el carácter ~12.000, después del tope de 8.000.
const RELLENO = 'Artículo de relleno sobre la vida institucional. '.repeat(250);
const PAGINA = `<div id="ctl00_ContentPlaceHolderMain_pnl"><p>${RELLENO}</p><p>La inasistencia máxima es del 25 por ciento de las clases dictadas.</p></div>`;

// PDF de una página con ~24.000 caracteres de texto de verdad y la materia buscada al final.
function pdfLargo(): Uint8Array {
  const lineas = Array.from({ length: 480 }, (_, i) => `(9.9.${100 + i} Taller Ficticio turno noche sede Monserrat) Tj T*`);
  lineas.push('(9.9.999 Oceanografia Ficticia del 11/01 al 29/01) Tj T*');
  const cont = `BT /F1 4 Tf 4 TL 10 1990 Td ${lineas.join('\n')} ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 2000]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${cont.length}>>\nstream\n${cont}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let pdf = '%PDF-1.4\n';
  const off = objs.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

const CALENDARIOS = ['403', '428']; // MenuItemId del calendario académico y de los cronogramas
let s: Simulada;
beforeAll(async () => {
  s = await levantar((u) => {
    if (u.host === 'dre.uade.edu.ar') return new Response(pdfLargo() as never, { headers: { 'content-type': 'application/pdf' } });
    if (u.pathname !== '/Principal.aspx') return undefined;
    return CALENDARIOS.includes(u.searchParams.get('MenuItemId') ?? '')
      ? new Response(null, { status: 302, headers: { location: 'https://dre.uade.edu.ar/verano.pdf' } })
      : new Response(PAGINA, { headers: { 'content-type': 'text/html' } });
  });
});
afterAll(() => s.cerrar());

describe('webcampus_section', () => {
  it('con query encuentra lo que está después del carácter 8.000', async () => {
    const r = await s.llamar('webcampus_section', { section: 'normativa_academica', query: 'inasistencia' });
    expect(r.data.fragmentos.join(' ')).toContain('25 por ciento');
  });

  it('una copia local guardada con la clave vieja (seccion:v2) no se usa: vuelve a leer', async () => {
    const { cache, TTL } = await import('../src/cache/cache.js');
    await cache.get('seccion:v2:guia_alumnos', TTL.semana, async () => ({ seccion: 'guia_alumnos', fuente: 'https://www.webcampus.uade.edu.ar/viejo', texto: 'RECORTE VIEJO' }));
    const antes = s.pedidos.length;
    const r = await s.llamar('webcampus_section', { section: 'guia_alumnos', query: 'inasistencia' });
    expect(s.pedidos.length).toBeGreaterThan(antes);
    expect(r.data.fragmentos.join(' ')).toContain('25 por ciento');
  });
});

describe('uade_academic_calendar', () => {
  it('con query encuentra una materia que está después del carácter 20.000', async () => {
    const r = await s.llamar('uade_academic_calendar', { topic: 'inscripciones', query: 'oceanografia' });
    expect(r.texto).toContain('11/01 al 29/01');
  });

  it('sin query, si cortó el documento lo dice', async () => {
    const r = await s.llamar('uade_academic_calendar', { topic: 'inscripciones' });
    expect(r.texto).not.toContain('9.9.999');
    expect(r.texto).toMatch(/recortado/);
    expect(r.data.documentos[0].texto.length).toBeLessThan(20_100);
  });
});
