// La búsqueda dentro de un documento (#100): no se gasta en palabras vacías, los signos pegados a una
// palabra no la cambian, los códigos con puntos se buscan enteros y el corte por el tope se avisa.
import { describe, expect, it } from 'vitest';
import { fragmentos } from '../src/sources/docs/fragmentos.js';
import { partesDelPrograma } from '../src/sources/webcampus/programas.js';

// Una lista de verano sintética: 40 materias con "para" y "las" por todos lados, y la buscada al final.
const LISTA = Array.from({ length: 40 }, (_, i) => `9.9.${100 + i} TALLER FICTICIO ${i} para las personas que cursan para las sedes. ${'Detalle de la clase. '.repeat(12)}`).join(' ');
const TEXTO = `${LISTA} 9.9.777 GESTIÓN DE LAS PERSONAS EN ORGANIZACIONES del 11/01 al 29/01.`;
const AVISO = /hay más apariciones/;

describe('query sobre un documento largo', () => {
  it.each(['Gestión de las Personas en Organizaciones', 'fechas para gestión'])('"%s" llega a la materia buscada', (query) => {
    expect(fragmentos(TEXTO, query).join(' ')).toContain('9.9.777');
  });

  it.each(['organizaciones, talleres', '¿organizaciones?', '"organizaciones"', 'organizaciones.'])('%s: los signos no cambian la búsqueda', (query) => {
    expect(fragmentos(TEXTO, query).join(' ')).toContain('9.9.777');
  });

  it('una consulta que solo tiene palabras vacías las busca igual', () => {
    expect(fragmentos('Requisitos para las becas de grado.', 'para las')).toHaveLength(1);
  });

  it('un código con puntos se busca entero: no trae las filas que solo comparten "071"', () => {
    const texto = `3.4.071 PROGRAMACIÓN I turno mañana. ${'Relleno de la lista. '.repeat(60)} 9.9.071 OTRA MATERIA turno noche.`;
    const f = fragmentos(texto, '3.4.071');
    expect(f).toHaveLength(1);
    expect(f[0]).toContain('PROGRAMACIÓN I');
    expect(f[0]).not.toContain('OTRA MATERIA');
  });

  it('si quedan apariciones afuera por el tope, el último elemento lo dice', () => {
    const f = fragmentos(TEXTO, 'taller');
    expect(f).toHaveLength(9); // 8 fragmentos y el aviso
    expect(f.slice(0, 8).join(' ')).not.toMatch(AVISO);
    expect(f[8]).toMatch(AVISO);
  });

  it('si entran todas las apariciones, no hay aviso', () => {
    expect(fragmentos(TEXTO, 'organizaciones').join(' ')).not.toMatch(AVISO);
    expect(fragmentos(TEXTO, 'organizaciones')).toHaveLength(1);
  });
});

describe('programa de una materia', () => {
  it('"¿bibliografía?" trae la sección Bibliografía', () => {
    const programa = 'Programa I. Objetivos aprender II. Contenidos temas III. Evaluación parcial IV. Bibliografía libros';
    expect(partesDelPrograma(programa, '¿bibliografía?').join(' ')).toContain('IV. Bibliografía');
  });
});
