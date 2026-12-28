// PIA falla en el medio de pia_add_to_cart. Desde que se aprieta "Agregar al carrito", el error tiene
// que decir que la clase o el examen puede haber quedado ahí; antes de eso, no. Las páginas de PIA son
// de mentira y ninguna tiene más botones que los del recorrido: sin navegador y sin red.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { registerPiaTools } from '../src/tools/pia.js';

const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');

type Paso = 'buscar' | 'alta' | 'confirmarCarrito' | 'pantallaFinal';
// Lo que tira Playwright cuando un paso no responde, con su registro interno.
const seCuelga = (sel: string) => Object.assign(new Error(`locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for locator('${sel}')\n`), { name: 'TimeoutError' });

abstract class PaginaPia {
  dir = 'about:blank';
  buscado = false;
  altas: string[] = []; // clicks en "Agregar al carrito" que llegaron a PIA
  falla: Paso | null = null;
  html: string | null = null; // la última pantalla, si no es la de siempre
  on() {} off() {}
  url() { return this.dir; }
  async goto(u: string) { this.dir = u; this.buscado = false; }
  async bringToFront() {} async waitForLoadState() {} async waitForTimeout() {}
  async waitForURL(ok: (u: URL) => boolean) { if (!ok(new URL(this.dir))) throw seCuelga('la pantalla siguiente'); }
  abstract locator(sel: string): unknown;
  protected paso(p: Paso, sel: string, hacer: () => void) {
    return async () => { if (this.falla === p) throw seCuelga(sel); hacer(); };
  }
}

class PaginaExamen extends PaginaPia {
  async content() { return this.html ?? fx('pia-examen/terminos.html'); }
  getByText() { return { first: () => ({ click: async () => { this.dir = 'https://pia.uade.edu.ar/Pia/InscripcionExamenSeleccionarClase.aspx'; } }) }; }
  locator(sel: string): unknown {
    if (sel.endsWith('TextBoxCodigo')) return { fill: async () => {} };
    if (sel.endsWith('btnBuscar')) return { click: this.paso('buscar', sel, () => { this.buscado = true; }) };
    if (sel.endsWith('btnConfirmarCarrito')) return { click: this.paso('confirmarCarrito', sel, () => { if (this.falla !== 'pantallaFinal') this.dir = 'https://pia.uade.edu.ar/Pia/TerminosYCondicionesTexto.aspx'; }) };
    if (sel.endsWith(' th')) return { allInnerTexts: async () => ['Sede', 'Clase', 'Vacantes', 'Materia', 'Turno', 'Día', 'Horario', 'Fecha'] };
    if (sel.endsWith(' tr')) {
      const fila = { locator: (s: string) => (s === 'td'
        ? { allInnerTexts: async () => ['CENTRO', '1111', '50', 'MATERIA 9.9.201', 'NOCHE', 'LUNES', '18:30', '10/11/2031'] }
        : { click: this.paso('alta', s, () => { this.altas.push('1111'); }) }) };
      const filas = { ...fila, filter: () => filas, first: () => ({ waitFor: async () => {} }), count: async () => (this.buscado ? 1 : 0), nth: () => fila };
      return filas;
    }
    return { first: () => ({ waitFor: async () => {} }), click: async () => {} }; // la tilde que resuelve el nombre y la de los términos
  }
}

class PaginaClase extends PaginaPia {
  async content() { return this.html ?? fx('pia/finalizar.html'); }
  locator(sel: string): unknown {
    const nodo = (o: object) => { const n = { filter: () => n, first: () => n, waitFor: async () => {}, count: async () => 1, ...o }; return n; };
    if (sel.includes('$btnBuscar"')) return nodo({ click: this.paso('buscar', sel, () => { this.buscado = true; }) });
    if (sel.includes('$btnConfirmarCarrito"')) return nodo({ click: this.paso('confirmarCarrito', sel, () => { if (this.falla !== 'pantallaFinal') this.dir = 'https://inscripcionespia.uade.edu.ar/InscripcionFinalizar.aspx'; }) });
    if (sel.endsWith(' option')) return { evaluateAll: async () => [{ id: '1', nombre: 'NOCHE' }] };
    if (sel.startsWith('select')) return { selectOption: async () => {} };
    if (sel === 'table.gridViewMaterias tr') return nodo({ locator: () => nodo({ check: async () => {} }) });
    if (sel === 'table.grillaInscripcion tr') {
      return nodo({ count: async () => (this.buscado ? 1 : 0), locator: (s: string) => (s.includes('btnCarritoAlta')
        ? nodo({ click: this.paso('alta', s, () => { this.altas.push('1111'); }) })
        : nodo({ inputValue: async () => '', innerText: async () => '50' })) });
    }
    if (sel.startsWith('.ui-dialog')) return nodo({ click: async () => { throw seCuelga(sel); } }); // PIA no pide aceptar nada
    if (sel.includes('$btnSeleccionarMaterias"')) return nodo({ click: async () => {} });
    return nodo({}); // lo que el recorrido solo espera
  }
}

const ventana = (tipo: string, link: string) => ({ sede: null, nombre: `Ventana de ${tipo}`, tipo, abierta: true, desde: null, hasta: null, link });
const insc = {
  linkProgramacion: async () => '/x',
  ventanas: async () => [ventana('examenes', 'https://pia.uade.edu.ar/Pia/InscripcionAgregar.aspx?param=FICTICIO'), ventana('inscripcion', 'https://inscripcionespia.uade.edu.ar/InscripcionClaseBuscar.aspx?param=FICTICIO')],
};
const wc = {
  historial: async () => ({ materias: [{ codigo: '9.9.201', nombre: 'MATERIA 9.9.201', situacion: 'final_pendiente', fechaRegularizacion: '2030-07-01', vencimientoRegularidad: null }] }),
  correlativas: async () => ({ plan: '1', materias: [{ codigo: '9.9.201', nombre: 'MATERIA 9.9.201', anio: null, cuatrimestre: null, anteriores: [] }] }),
  examenesPrevios: async () => ({ archivo: 'x', filtro: '', examenes: [{ codigo: '9.9.201', materia: 'MATERIA 9.9.201', sede: 'CENTRO', fecha: '2031-11-10', hora: '18:30' }] }),
  oferta: async () => [{ codigo: '9.9.201', materia: 'MATERIA 9.9.201', sede: 'CENTRO', clase: '1111', regimen: 'SEMANAL', idioma: 'ESPAÑOL', turno: 'NOCHE', anio: '', dias: ['L'], horario: '18:30 - 22:30', desde: '2031-08-04', hasta: '2031-12-08', regimenAprobacion: null }],
};

type R = { content: { text: string }[]; isError?: boolean };
async function agregar(kind: 'exam' | 'class', pagina: PaginaPia): Promise<R> {
  const tools: Record<string, (a: object, extra: object) => Promise<R>> = {};
  const server = {
    registerTool: (n: string, _c: unknown, cb: never) => { tools[n] = cb; },
    server: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput: async () => ({ action: 'accept', content: { confirmo: true } }) },
  };
  registerPiaTools(server as never, new Set(['pia.leer', 'pia.carrito']) as never, wc as never, insc as never, {} as never, async () => {}, async () => pagina as unknown as Page);
  return tools.pia_add_to_cart!({ kind, subject: '9.9.201', classNumber: '1111' }, { signal: new AbortController().signal });
}

describe.each([
  { kind: 'exam' as const, que: 'el examen de 9.9.201 (clase 1111)', nueva: () => new PaginaExamen() },
  { kind: 'class' as const, que: 'la clase 1111 de 9.9.201', nueva: () => new PaginaClase() },
])('pia_add_to_cart ($kind) cuando PIA falla', ({ kind, que, nueva }) => {
  it('sin fallas, llega a la pantalla final (la página de mentira sirve)', async () => {
    const p = nueva();
    const r = await agregar(kind, p);
    expect(r.isError, r.content[0]!.text).toBeUndefined();
    expect(p.altas).toEqual(['1111']);
  });

  it.each([
    { falla: 'alta' as const, altas: [] },
    { falla: 'confirmarCarrito' as const, altas: ['1111'] },
    { falla: 'pantallaFinal' as const, altas: ['1111'] },
  ])('en "$falla": dice qué puede haber quedado en el carrito y qué hacer, sin el registro de Playwright', async ({ falla, altas }) => {
    const p = nueva();
    p.falla = falla;
    const r = await agregar(kind, p);
    const t = r.content[0]!.text;
    expect(p.altas).toEqual(altas); // una sola vez: no se reintenta
    expect(r.isError).toBe(true);
    expect(t).toContain(`${que} puede haber quedado en el carrito`);
    // Lo que se sabe es qué hizo el MCP; la persona pudo apretar Finalizar en su ventana.
    expect(t).toContain('El MCP no apretó Finalizar');
    expect(t).not.toContain('No se inscribió nada');
    expect(t).toMatch(/revisá el carrito en la ventana de PIA.*borral/);
    expect(t).not.toMatch(/Timeout|Call log|locator|waiting for/);
  });

  it('si la última pantalla cambió y no se sabe leer, también lo dice, además del texto de la página', async () => {
    const p = nueva();
    p.html = '<html><body><p>Pantalla nueva de PIA</p></body></html>';
    const t = (await agregar(kind, p)).content[0]!.text;
    expect(p.altas).toEqual(['1111']);
    expect(t).toContain(`${que} puede haber quedado en el carrito`);
    expect(t).toContain('Pantalla nueva de PIA');
  });

  it('antes del alta, no dice que algo haya quedado en el carrito', async () => {
    const p = nueva();
    p.falla = 'buscar';
    const r = await agregar(kind, p);
    expect(p.altas).toEqual([]);
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).not.toMatch(/carrito/i);
  });
});
