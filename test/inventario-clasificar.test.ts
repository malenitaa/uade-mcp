import { describe, expect, it } from 'vitest';
// @ts-expect-error: módulo .mjs de scripts/, sin tipos
import { estadoPdf, destinoDeEnlace } from '../scripts/inventario-clasificar.mjs';

describe('inventario: un PDF sin texto legible', () => {
  it('si el MCP lo manda como imagen, lo lee (no es "lee mal")', () => {
    expect(estadoPdf({ legible: false, comoImagen: true, escaneado: false })).toEqual({ mcp: 'lee', motivo: 'sin texto legible: va como imagen' });
  });
  it('si no se puede dibujar (JPEG 2000, por ejemplo), lo lee mal', () => {
    expect(estadoPdf({ legible: false, comoImagen: false, escaneado: true })).toEqual({ mcp: 'mal', motivo: 'PDF escaneado que no se puede mandar como imagen' });
    expect(estadoPdf({ legible: false, comoImagen: false, escaneado: false })).toEqual({ mcp: 'mal', motivo: 'PDF sin texto legible que no se puede mandar como imagen' });
  });
  it('con texto legible no cambia nada', () => {
    expect(estadoPdf({ legible: true, comoImagen: false, escaneado: false })).toBeNull();
  });
});

describe('inventario: a dónde lleva un link', () => {
  it('un link por http a un sitio del MCP se visita por https, no es externo', () => {
    expect(destinoDeEnlace(new URL('http://www.webcampus.uade.edu.ar/'))).toEqual({ tipo: 'propio', url: 'https://www.webcampus.uade.edu.ar/' });
  });
  it('el sitio de inscripciones es propio (lo cubren sus tools)', () => {
    expect(destinoDeEnlace(new URL('https://inscripciones.uade.edu.ar/'))).toEqual({ tipo: 'propio', url: 'https://inscripciones.uade.edu.ar/' });
  });
  it('un .docx o .xlsx de dre es un documento Office que el MCP no lee, no un sitio externo', () => {
    expect(destinoDeEnlace(new URL('https://www.dre.uade.edu.ar/becas/vigente/Instructivo%20de%20Beca.docx'))).toEqual({ tipo: 'office', url: 'https://www.dre.uade.edu.ar/becas/vigente/Instructivo%20de%20Beca.docx' });
    expect(destinoDeEnlace(new URL('https://www.dre.uade.edu.ar/becas/vigente/Planilla.xlsx'))).toMatchObject({ tipo: 'office' });
  });
  it('www.uade.edu.ar es el sitio oficial, que lee uade_website (aunque el link venga por http)', () => {
    expect(destinoDeEnlace(new URL('https://www.uade.edu.ar/acerca-de-uade/uade-hub'))).toEqual({ tipo: 'sitio', url: 'https://www.uade.edu.ar/acerca-de-uade/uade-hub' });
    expect(destinoDeEnlace(new URL('http://www.uade.edu.ar/'))).toEqual({ tipo: 'sitio', url: 'https://www.uade.edu.ar/' });
  });
  it('un sitio de terceros sigue siendo externo', () => {
    expect(destinoDeEnlace(new URL('https://www.instagram.com/x/'))).toEqual({ tipo: 'externo', url: 'https://www.instagram.com/x/' });
  });
});
