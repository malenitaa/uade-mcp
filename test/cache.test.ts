import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Cache, type KeyStore } from '../src/cache/cache.js';

const memKeys = (): KeyStore & { k: Buffer | null } => {
  const s = { k: null as Buffer | null, get: () => s.k, set: (k: Buffer) => { s.k = k; }, delete: () => { s.k = null; } };
  return s;
};

describe('caché local cifrada', () => {
  it('guarda cifrado: el archivo no contiene los datos en claro', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const c = new Cache(file, memKeys(), true);
    await c.get('historial', 1000, async () => ({ nota: 8, materia: 'MATERIA SECRETA' }));
    expect(readFileSync(file).toString('latin1')).not.toContain('MATERIA SECRETA');
  });

  it('si la clave se borró o cambió desde afuera (logout en otro proceso), lo que quedó en memoria no se entrega ni vuelve al disco', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const keys = memKeys();
    const abierto = new Cache(file, keys, true);
    await abierto.get('historial', 1e9, async () => 'DATOS DE A');
    new Cache(file, keys, true).destroy(); // lo que hace `uade-mcp logout`
    expect((await abierto.get('historial', 1e9, async () => 'DATOS DE B')).value).toBe('DATOS DE B');
    await abierto.get('otra', 1e9, async () => 1);
    const nuevo = new Cache(file, keys, true);
    expect((await nuevo.get('historial', 1e9, async () => 'nada')).value).toBe('DATOS DE B');
  });

  it('un pedido que estaba en curso cuando se borró la clave no se guarda', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const keys = memKeys();
    const abierto = new Cache(file, keys, true);
    await abierto.get('x', 1e9, async () => 1);
    const r = await abierto.get('historial', 1e9, async () => { new Cache(file, keys, true).destroy(); return 'DATOS DE A'; });
    expect(r.value).toBe('DATOS DE A');
    expect((await new Cache(file, keys, true).get('historial', 1e9, async () => 'nada')).value).toBe('nada');
  });

  it('el primer pedido de todos (todavía sin clave) tampoco se guarda si hubo un logout en el medio, ni cae en la copia de quien entra después', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const keys = memKeys();
    const abierto = new Cache(file, keys, true);
    await abierto.get('historial', 1e9, async () => { new Cache(file, keys, true).destroy(); return 'DATOS DE A'; });
    expect((await new Cache(file, keys, true).get('historial', 1e9, async () => 'nada')).value).toBe('nada');

    const file2 = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const keys2 = memKeys();
    const abierto2 = new Cache(file2, keys2, true);
    await abierto2.get('historial', 1e9, async () => {
      new Cache(file2, keys2, true).destroy(); // logout de A
      await new Cache(file2, keys2, true).get('otra', 1e9, async () => 'DE B'); // entra B y crea su clave
      return 'DATOS DE A';
    });
    expect((await new Cache(file2, keys2, true).get('historial', 1e9, async () => 'DATOS DE B')).value).toBe('DATOS DE B');
  });

  it('devuelve lo guardado hasta que vence, y después vuelve a pedir', async () => {
    let t = 0; let pedidos = 0;
    const c = new Cache(join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), memKeys(), true, () => t);
    const fn = async () => ++pedidos;
    expect((await c.get('x', 100, fn)).value).toBe(1);
    t = 50; expect((await c.get('x', 100, fn)).value).toBe(1);
    t = 150; expect((await c.get('x', 100, fn)).value).toBe(2);
  });

  it('si UADE falla pero hay copia vieja, la devuelve avisando; sin copia, el error sigue', async () => {
    let t = 0;
    const c = new Cache(join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), memKeys(), true, () => t);
    const vencida = Object.assign(new Error('No hay sesión'), { name: 'SessionExpiredError' });
    await expect(c.get('x', 100, async () => { throw vencida; })).rejects.toThrow('No hay sesión');
    await c.get('x', 100, async () => 'dato');
    t = 500;
    const r = await c.get('x', 100, async () => { throw vencida; });
    expect(r.value).toBe('dato');
    expect(r.actualizado).toMatch(/^1970-01-01T00:00:00.000Z \(copia guardada, no se pudo actualizar: sesión vencida\)$/);
    t = 100 + 31 * 24 * 60 * 60 * 1000; // pasados 30 días del vencimiento, la copia se descarta
    await c.get('otra', 100, async () => 1);
    await expect(c.get('x', 100, async () => { throw vencida; })).rejects.toThrow('No hay sesión');
  });

  it('quien pide puede guardar por menos tiempo según lo que salió (por ejemplo, una respuesta con fallas)', async () => {
    let t = 0;
    const c = new Cache(join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), memKeys(), true, () => t);
    let pedidos = 0;
    const pedir = () => c.get('cal', 10_000, async () => { pedidos++; return { fallas: pedidos === 1 }; }, (v) => (v.fallas ? 100 : 10_000));
    await pedir();
    t = 50;
    expect((await pedir()).value.fallas).toBe(true); // dentro de los 100 ms
    t = 150;
    expect((await pedir()).value.fallas).toBe(false); // vencido antes: se volvió a pedir
    t = 5_000;
    await pedir();
    expect(pedidos).toBe(2); // la buena dura los 10 s
  });

  it('lo guardado antes con fallas, por el tiempo largo, también se vuelve a pedir pasado el corto', async () => {
    let t = 0;
    const c = new Cache(join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), memKeys(), true, () => t);
    await c.get('cal', 10_000, async () => ({ fallas: true })); // versión vieja: sin ttlDe
    t = 150;
    const r = await c.get('cal', 10_000, async () => ({ fallas: false }), (v) => (v.fallas ? 100 : 10_000));
    expect(r.value.fallas).toBe(false);
  });

  it('con otra clave no se puede leer (y arranca vacía)', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    await new Cache(file, memKeys(), true).get('x', 10_000, async () => 'dato');
    let pedidos = 0;
    await new Cache(file, memKeys(), true).get('x', 10_000, async () => { pedidos++; return 'nuevo'; });
    expect(pedidos).toBe(1);
  });

  it('refrescar por tema y destruir (logout)', async () => {
    const keys = memKeys();
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const c = new Cache(file, keys, true);
    await c.get('cursada:', 10_000, async () => 1);
    await c.get('cuenta', 10_000, async () => 2);
    expect(c.clear('cuenta')).toBe(1);
    c.destroy();
    expect(keys.k).toBeNull();
    expect(() => readFileSync(file)).toThrow();
  });

  describe('refrescar obliga a releer y conserva lo que había como respaldo (#154)', () => {
    const DIA = 24 * 60 * 60 * 1000;
    const caida = async () => { throw new Error('WebCampus respondió 503'); };
    const armar = () => {
      const r = { t: 0, file: join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), keys: memKeys() };
      return Object.assign(r, { nueva: () => new Cache(r.file, r.keys, true, () => r.t) });
    };

    it('si la relectura falla, vuelve la copia con su fecha y el motivo', async () => {
      const r = armar(), c = r.nueva();
      await c.get('cuenta', DIA, async () => 'viejo');
      r.t = 1000;
      expect(c.clear()).toBe(1);
      let pedidos = 0;
      const leido = await c.get('cuenta', DIA, async () => { pedidos++; return caida(); });
      expect(pedidos).toBe(1);
      expect(leido).toEqual({ value: 'viejo', actualizado: '1970-01-01T00:00:00.000Z (copia guardada, no se pudo actualizar: UADE no respondió)' });
    });

    it('si la relectura sale bien, del dato viejo no queda nada, tampoco en el archivo', async () => {
      const r = armar(), c = r.nueva();
      await c.get('cuenta', DIA, async () => 'viejo');
      c.clear();
      await c.get('cuenta', DIA, async () => 'nuevo');
      expect((await c.get('cuenta', DIA, caida)).value).toBe('nuevo'); // y vale su plazo entero: no se vuelve a pedir
      r.t = 2 * DIA;
      expect((await r.nueva().get('cuenta', DIA, caida)).value).toBe('nuevo'); // otro proceso, con la copia vencida
    });

    it('refrescar un tema no vence los demás', async () => {
      const r = armar(), c = r.nueva();
      await c.get('cuenta', DIA, async () => 'cuenta vieja');
      await c.get('cursada:', DIA, async () => 'cursada vieja');
      c.clear('cuenta');
      expect((await c.get('cursada:', DIA, async () => 'cursada nueva')).value).toBe('cursada vieja');
      expect((await c.get('cuenta', DIA, async () => 'cuenta nueva')).value).toBe('cuenta nueva');
    });

    it('algo leído hace mucho y todavía vigente también queda de respaldo', async () => {
      const r = armar(), c = r.nueva();
      await c.get('programa', 60 * DIA, async () => 'programa');
      r.t = 40 * DIA;
      c.clear();
      await c.get('otra', DIA, async () => 1); // guardar algo es lo que limpia las copias de más de 30 días
      expect((await c.get('programa', 60 * DIA, caida)).value).toBe('programa');
    });
  });

  it('descartar todo no toca el estado propio del MCP ("mcp:"); destruir sí', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc');
    const c = new Cache(file, memKeys(), true);
    await c.get('cursada:', 10_000, async () => 1);
    await c.get('mcp:version', 10_000, async () => 'ya preguntó');
    expect(c.clear()).toBe(1);
    expect((await c.get('mcp:version', 10_000, async () => 'otra vez')).value).toBe('ya preguntó');
    c.destroy();
    expect((await c.get('mcp:version', 10_000, async () => 'otra vez')).value).toBe('otra vez');
  });

  it('se puede desactivar (UADE_MCP_CACHE=0)', async () => {
    let pedidos = 0;
    const c = new Cache(join(mkdtempSync(join(tmpdir(), 'c-')), 'cache.enc'), memKeys(), false);
    await c.get('x', 10_000, async () => ++pedidos);
    await c.get('x', 10_000, async () => ++pedidos);
    expect(pedidos).toBe(2);
  });
});
