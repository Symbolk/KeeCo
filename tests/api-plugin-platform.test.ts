import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/**
 * Agent plugin market and tenant installation routes are not part of the
 * process. Plugins are Cordis modules mounted by the composition profile.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('retired agent plugin surfaces', () => {
  it('does not register the plugin market or tenant installation routes', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/plugin-packages' })).statusCode).toBe(404);
    expect((await built.app.inject({ url: '/api/v1/plugin-market/offers' })).statusCode).toBe(404);
    const status = (await built.app.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string }[];
    };
    expect(status.components.some((component) => component.id === 'plugin-platform')).toBe(false);
  });
});
