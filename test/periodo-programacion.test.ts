// De qué cuatrimestre es la programación de clases, con el reloj fijo. Datos sintéticos.
// Tiene que dar lo mismo en cualquier zona horaria: TZ=UTC y TZ=Asia/Tokyo npx vitest run <este archivo>.
import { describe, expect, it } from 'vitest';
import type { ClaseOfertada } from '../src/sources/webcampus/parse.js';
import { periodoProgramacion } from '../src/tools/inscripciones.js';

const clase = (desde: string, hasta: string, over: Partial<ClaseOfertada> = {}): ClaseOfertada => ({
  codigo: '9.9.001', materia: 'MATERIA DE PRUEBA', sede: 'MONSERRAT', clase: '1', regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE',
  anio: '', dias: ['L'], horario: '18:30 - 22:30', desde, hasta, regimenAprobacion: null, ...over,
});
const marzo = clase('2027-03-15', '2027-07-03');
const verano = clase('2027-01-18', '2027-01-23', { turno: 'INTENSIVO', sede: 'PINAMAR' });

describe('de qué cuatrimestre es la programación (#150)', () => {
  it('un intensivo de verano ya empezado no convierte a marzo en el cuatrimestre en curso', () => {
    const p = periodoProgramacion([verano, marzo], new Date('2027-02-10T12:00:00-03:00'))!;
    expect(p.aviso).toBe('Programación del próximo cuatrimestre: clases del 15/03/2027 al 03/07/2027.');
    expect([p.desde, p.hasta]).toEqual(['2027-03-15', '2027-07-03']);
  });

  it('la noche anterior al inicio (22:00 de Buenos Aires, ya es mañana en UTC) sigue siendo el próximo', () => {
    expect(periodoProgramacion([marzo], new Date('2027-03-14T22:00:00-03:00'))!.aviso).toMatch(/^Programación del próximo cuatrimestre/);
  });

  it('el primer día a las 00:30 de Buenos Aires ya es el cuatrimestre en curso', () => {
    expect(periodoProgramacion([marzo], new Date('2027-03-15T00:30:00-03:00'))!.aviso).toMatch(/cuatrimestre en curso \(15\/03\/2027 al 03\/07\/2027\)/);
  });

  it('con solo intensivos usa las fechas de los intensivos', () => {
    const antes = periodoProgramacion([verano], new Date('2027-01-10T12:00:00-03:00'))!;
    expect(antes.aviso).toContain('clases del 18/01/2027 al 23/01/2027');
    expect(periodoProgramacion([verano], new Date('2027-01-20T12:00:00-03:00'))!.aviso).toContain('en curso (18/01/2027 al 23/01/2027)');
  });
});
