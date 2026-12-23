// El audit de dependencias frena por todo menos los avisos anotados uno por uno en scripts/auditar.mjs.
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: módulo .mjs de scripts/, sin tipos
import { ACEPTADOS, avisosQueFrenan } from '../scripts/auditar.mjs';

const aviso = (id: string, name: string, severity: string) => ({ name, severity, title: `${name}: algo`, url: `https://github.com/advisories/${id}` });
// Como el JSON de npm: el paquete con la falla trae el aviso y los que dependen de él, solo su nombre.
const informe = (...avisos: ReturnType<typeof aviso>[]) => ({
  vulnerabilities: { ...Object.fromEntries(avisos.map((a, i) => [`${a.name}-${i}`, { via: [a] }])), cheerio: { via: avisos.map((a) => a.name) } },
});
const ids = (r: { url: string }[]) => r.map((a) => a.url.split('/').at(-1));

describe('avisosQueFrenan', () => {
  const [aceptado] = Object.keys(ACEPTADOS) as [string];

  it('deja pasar un aviso anotado, y solo ese', () => {
    expect(avisosQueFrenan(informe(aviso(aceptado, 'domutils', 'high')), 'low')).toEqual([]);
    expect(ids(avisosQueFrenan(informe(aviso(aceptado, 'domutils', 'high'), aviso('GHSA-nuevo', 'domutils', 'high')), 'low'))).toEqual(['GHSA-nuevo']);
  });
  it('un aviso anotado para domutils no vale para otro paquete', () => {
    expect(ids(avisosQueFrenan(informe(aviso(aceptado, 'otro', 'high')), 'low'))).toEqual([aceptado]);
  });
  it('respeta la severidad mínima', () => {
    const r = informe(aviso('GHSA-a', 'a', 'low'), aviso('GHSA-b', 'b', 'moderate'), aviso('GHSA-c', 'c', 'high'), aviso('GHSA-d', 'd', 'critical'));
    expect(ids(avisosQueFrenan(r, 'low'))).toEqual(['GHSA-a', 'GHSA-b', 'GHSA-c', 'GHSA-d']);
    expect(ids(avisosQueFrenan(r, 'high'))).toEqual(['GHSA-c', 'GHSA-d']);
  });
  it('una severidad desconocida frena', () => {
    expect(ids(avisosQueFrenan(informe(aviso('GHSA-x', 'x', 'rara')), 'high'))).toEqual(['GHSA-x']);
  });
  it('si npm no devuelve un informe, falla en vez de dar ok', () => {
    expect(() => avisosQueFrenan({ message: 'request to registry failed' }, 'low')).toThrow(/npm audit/);
  });
});

describe('parse5', () => {
  it('dos surrogates bajos seguidos no lo hacen fallar (GHSA-wp8c-jm64-5g84)', () => {
    expect(cheerio.load('<p>hola \uDC00\uDC00</p>')('p').text()).toContain('hola');
  });
});
