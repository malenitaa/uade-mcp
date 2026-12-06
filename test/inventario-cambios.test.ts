import { describe, expect, it } from 'vitest';
// @ts-expect-error: módulo .mjs de scripts/, sin tipos
import { compararInventarios, resumenCambios } from '../scripts/inventario-cambios.mjs';

const pagina = (titulo: string, url: string, extra: Record<string, unknown> = {}) => ({
  fuente: 'WebCampus', grupo: 'General › Interés', titulo, url, tipo: 'pagina', host: null, acceso: 'login', mcp: 'lee', tool: 'webcampus_section', nota: null,
  huella: { titulos: ['Becas'], linksPorHost: { 'www.dre.uade.edu.ar': 50 }, caracteresTexto: 2000, imagenes: 1 }, pdf: null, ...extra,
});
const pdf = (titulo: string, url: string, caracteres: number, paginas = 10) => ({
  fuente: 'WebCampus', grupo: 'Becas', titulo, url, tipo: 'pdf', host: 'dre.uade.edu.ar', acceso: 'publico', mcp: 'lee', tool: null, nota: null, huella: null,
  pdf: { paginas, legible: true, caracteres, escaneado: false, links: [] },
});
const corrida = (fecha: string, items: unknown[]) => ({ meta: { fecha, fuentes: ['webcampus'], errores: [] }, items });

describe('identidad de un ítem entre corridas', () => {
  const banner = (n: number, url: string) => ({ ...pdf(`Banner ${n}`, url, 500), grupo: 'Home › banners' });

  it('un banner que solo cambió de posición no es nuevo ni desaparecido: se lo reconoce por el link', () => {
    const c = compararInventarios(
      corrida('2026-11-07', [banner(1, 'https://dre.uade.edu.ar/cambioalta.pdf'), banner(2, 'https://dre.uade.edu.ar/gym.pdf')]),
      corrida('2026-12-06', [banner(3, 'https://dre.uade.edu.ar/cambioalta.pdf'), banner(1, 'https://dre.uade.edu.ar/nuevo.pdf')]),
    );
    expect(c.nuevos.map((i: { url: string }) => i.url)).toEqual(['https://dre.uade.edu.ar/nuevo.pdf']);
    expect(c.quitados.map((i: { url: string }) => i.url)).toEqual(['https://dre.uade.edu.ar/gym.pdf']);
  });

  it('una URL que solo cambia mayúsculas es el mismo documento', () => {
    const c = compararInventarios(corrida('2026-11-07', [pdf('Costa.pdf', 'https://www.dre.uade.edu.ar/calendario/Costa.pdf', 900)]), corrida('2026-12-06', [pdf('costa.pdf', 'https://www.dre.uade.edu.ar/calendario/costa.pdf', 900)]));
    expect([c.nuevos.length, c.quitados.length]).toEqual([0, 0]);
  });
});

describe('comparar dos corridas del inventario', () => {
  const antes = corrida('2026-11-07', [
    pagina('Becas', 'https://www.webcampus.uade.edu.ar/Contenidos/Becas.aspx'),
    pagina('Deportes', 'https://www.webcampus.uade.edu.ar/Contenidos/Deportes.aspx'),
    pdf('Normativa', 'https://dre.uade.edu.ar/normas.pdf', 30000),
    pdf('Housing viejo', 'https://dre.uade.edu.ar/housing.pdf', 500),
  ]);
  const despues = corrida('2026-12-06', [
    // Becas suma un link a un sitio nuevo (el acortador) y un título.
    pagina('Becas', 'https://www.webcampus.uade.edu.ar/Contenidos/Becas.aspx', { huella: { titulos: ['Becas', 'Más Becas'], linksPorHost: { 'www.dre.uade.edu.ar': 50, 'comunicacion.short.gy': 1 }, caracteresTexto: 2100, imagenes: 1 } }),
    // Deportes no cambia (un poco de texto de diferencia no cuenta).
    pagina('Deportes', 'https://www.webcampus.uade.edu.ar/Contenidos/Deportes.aspx', { huella: { titulos: ['Becas'], linksPorHost: { 'www.dre.uade.edu.ar': 50 }, caracteresTexto: 2050, imagenes: 1 } }),
    // La normativa cambia de tamaño y pasa a leerse mal.
    { ...pdf('Normativa', 'https://dre.uade.edu.ar/normas.pdf', 12000, 14), mcp: 'mal', motivo: 'PDF sin texto legible' },
    // Un ítem nuevo del menú, sin clasificar.
    { ...pagina('Simulador', 'https://www.webcampus.uade.edu.ar/Principal.aspx?MenuItemId=700'), acceso: '?', mcp: 'no', tool: null },
  ]);

  const c = compararInventarios(antes, despues);

  it('lista lo nuevo y lo que ya no está', () => {
    expect(c.nuevos.map((i: { titulo: string }) => i.titulo)).toEqual(['Simulador']);
    expect(c.quitados.map((i: { titulo: string }) => i.titulo)).toEqual(['Housing viejo']);
  });

  it('marca lo que cambió, con qué cambió, y no marca diferencias chicas de texto', () => {
    expect(c.cambiados.map((x: { item: { titulo: string } }) => x.item.titulo)).toEqual(['Becas', 'Normativa']);
    const becas = c.cambiados[0];
    expect(becas.que).toEqual(expect.arrayContaining(['enlaza a un sitio nuevo: comunicacion.short.gy', 'título nuevo: Más Becas']));
    const normativa = c.cambiados[1];
    expect(normativa.que).toEqual(expect.arrayContaining(['el MCP pasó de "lee" a "mal" (PDF sin texto legible)', 'PDF: 10 → 14 páginas', 'texto: 30000 → 12000 caracteres']));
  });

  it('el resumen arranca por lo que hay que mirar y dice de qué fechas compara', () => {
    const md = resumenCambios(c, antes.meta, despues.meta);
    expect(md).toMatch(/^# Novedades del inventario: 07\/11\/2026 → 06\/12\/2026/);
    expect(md).toContain('1 nuevo · 2 cambiados · 1 que ya no está');
    expect(md.indexOf('## Sin clasificar')).toBeLessThan(md.indexOf('## Cambiaron'));
    expect(md).toContain('Simulador');
    expect(md).toContain('comunicacion.short.gy');
  });

  it('sin cambios lo dice en una línea', () => {
    const md = resumenCambios(compararInventarios(antes, antes), antes.meta, antes.meta);
    expect(md).toContain('Sin cambios desde la corrida anterior.');
  });

  it('una corrida con errores lo avisa: lo que falta puede ser de la corrida y no de UADE', () => {
    const conError = corrida('2026-12-06', []);
    conError.meta.errores = ['webcampus: sesión vencida'] as never;
    const md = resumenCambios(compararInventarios(antes, conError), antes.meta, conError.meta);
    expect(md).toContain('⚠️ La corrida tuvo errores');
    expect(md).toContain('webcampus: sesión vencida');
  });
});
