import { describe, expect, it } from 'vitest';
import { WebCampus } from '../src/sources/webcampus/index.js';

function conPedidos() {
  const pedidos: string[] = [];
  const client = { get: async (path: string) => { pedidos.push(path); return { html: '', url: new URL(path, 'https://www.webcampus.uade.edu.ar'), bytes: new Uint8Array([1]) }; } };
  return { pedidos, wc: new WebCampus(client as never) };
}

describe('adjuntos de WebCampus: solo se pide lo que está en /DocsDownload/', () => {
  it.each([
    '/otra/pagina.aspx',
    '/DocsDownload/../otra/pagina.aspx',
    '/DocsDownload/..%2Fotra/pagina.aspx',
    '/DocsDownload/..%5cotra/pagina.aspx',
    '/DocsDownload/..%252Fotra/pagina.aspx',
    '/DocsDownload/nota.pdf%00.aspx',
  ])('%s se rechaza sin pedirlo', async (ruta) => {
    const { pedidos, wc } = conPedidos();
    await expect(wc.archivo(ruta)).rejects.toThrow('Solo se leen adjuntos publicados en WebCampus.');
    expect(pedidos).toEqual([]);
  });

  it.each([
    ['/DocsDownload/Novedades/1001_1_adjunto.xlsx', '1001_1_adjunto.xlsx'],
    ['/DocsDownload/Novedades/Guía de exámenes (2027).pdf', 'Guía de exámenes (2027).pdf'],
  ])('%s se lee, con su nombre', async (ruta, nombre) => {
    const { pedidos, wc } = conPedidos();
    expect((await wc.archivo(ruta)).nombre).toBe(nombre);
    expect(pedidos).toHaveLength(1);
  });
});
