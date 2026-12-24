// La lectura del canal en un navegador real: cada texto queda a nombre de quien lo escribió.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type BrowserContext } from 'playwright-core';
import { elegirNavegador } from '../src/net/browser.js';
import { leerPosts } from '../src/sources/teams/index.js';

const navegador = elegirNavegador();
let ctx: BrowserContext | null = null;
beforeAll(async () => { if (navegador) ctx = await chromium.launchPersistentContext('', { executablePath: navegador.ruta, headless: true }); }, 60_000);
afterAll(async () => { await ctx?.close(); });

const autor = (n: string) => `<div data-tid="post-message-subheader"><span data-tid="message-author-name">${n}</span><time datetime="2031-03-10T12:00:00Z">10/03</time></div>`;
const cuerpo = (t: string) => `<div data-tid="message-body">${t}</div>`;
const post = (adentro: string) => `<div data-tid="channel-pane-message">${adentro}</div>`;

describe.skipIf(!navegador)('lectura del canal de Teams', { timeout: 60_000 }, () => {
  it('una respuesta anidada en un post sin cuerpo queda a nombre de quien respondió, no del autor del post', async () => {
    const page = await ctx!.newPage();
    await page.setContent([
      post(autor('Docente Ficticia') + cuerpo('Subí la guía')),
      post(autor('Docente Ficticia') + `<div class="respuestas">${autor('Alumna Ficticia')}${cuerpo('tengo un problema de salud')}</div>`),
      post(cuerpo('texto sin autor antes')),
    ].join(''));
    expect(await page.evaluate(leerPosts)).toEqual([
      { autor: 'Docente Ficticia', fecha: '2031-03-10T12:00:00Z', texto: 'Subí la guía' },
      { autor: 'Alumna Ficticia', fecha: '2031-03-10T12:00:00Z', texto: 'tengo un problema de salud' },
      { autor: null, fecha: null, texto: 'texto sin autor antes' },
    ]);
    await page.close();
  });
});
