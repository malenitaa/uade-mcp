// Las instrucciones que el servidor le manda al modelo no pueden desmentir a las tools que registra (#129).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TeamsLoginError } from '../src/sources/teams/index.js';
import { levantar, type Simulada } from './etapas/uade-simulada.js';

vi.mock('@napi-rs/keyring', async () => (await import('./etapas/uade-simulada.js')).llaveroSimulado);

let s: Simulada;
let instrucciones: string;
let tools: Awaited<ReturnType<Simulada['client']['listTools']>>['tools'];
beforeAll(async () => {
  s = await levantar();
  instrucciones = s.client.getInstructions()!;
  ({ tools } = await s.client.listTools());
});
afterAll(() => s.cerrar());

describe('instrucciones del servidor contra las tools registradas', () => {
  it('no dicen que todas las tools son de solo lectura mientras haya una que no lo es', () => {
    expect(tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name)).toContain('pia_add_to_cart');
    expect(instrucciones).not.toMatch(/all tools are read-only/i);
    expect(instrucciones).toMatch(/save files, open windows or add to the PIA cart/);
  });

  it('el ejemplo de lo que no está cubierto no es algo que una tool cubre', () => {
    expect(tools.map((t) => t.name)).toContain('teams_channel_news');
    const ejemplo = /does not cover something \(e\.g\. ([^)]*)\)/.exec(instrucciones)?.[1];
    expect(ejemplo).toBeTruthy();
    expect(ejemplo).not.toMatch(/teams/i);
  });

  it('teams_channel_news y su error de sesión nombran el mismo camino', () => {
    const descripcion = tools.find((t) => t.name === 'teams_channel_news')!.description!;
    expect(new TeamsLoginError().message).toContain('uade_login');
    expect(descripcion).toContain('uade_login');
    expect(descripcion).not.toContain('login-teams');
  });
});
