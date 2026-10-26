import Fastify from 'fastify';
import { symbols } from '@keeco/cordis';
import { expect, it } from 'vitest';
import { registerUIPluginState } from '../apps/api/src/ui-plugin-state.js';
import { registerAutomationRoutes } from '../apps/api/src/automations.js';
import type { AutomationHost } from '@keeco/automation';
it('reports only authenticated live generations and changes generation on reactivation', async () => {
  const app = Fastify();
  let current: object | null = {};
  let reads = 0;
  registerUIPluginState(app, {
    authenticated: (r) => r.headers['x-test-auth'] === 'yes',
    bindings: [
      {
        pluginKey: 'test.plugin',
        version: '0.1.0',
        current: () => {
          reads++;
          return current
            ? new Proxy(current, {
                get: (target, key) => (key === symbols.original ? target : Reflect.get(target, key))
              })
            : null;
        }
      }
    ]
  });
  try {
    expect((await app.inject('/api/v1/ui-plugins')).statusCode).toBe(401);
    expect(reads).toBe(0);
    const read = () => app.inject({ url: '/api/v1/ui-plugins', headers: { 'x-test-auth': 'yes' } });
    const first = await read();
    expect(first.headers['cache-control']).toContain('no-store');
    const generation = first.json().bindings[0].generation;
    expect((await read()).json().bindings[0].generation).toBe(generation);
    current = null;
    expect((await read()).json().bindings[0]).toMatchObject({ active: false, generation: null });
    current = {};
    expect((await read()).json().bindings[0].generation).not.toBe(generation);
  } finally {
    await app.close();
  }
});
it('automation routes resolve the current owner on each request and refuse closing/absent owners', async () => {
  const app = Fastify();
  let calls = 0;
  const owner = () =>
    ({
      available: true,
      list: async () => {
        calls++;
        return [];
      }
    }) as unknown as AutomationHost;
  let current: AutomationHost | null = owner();
  registerAutomationRoutes(app, {
    currentService: () => current,
    resolveActor: (r) =>
      r.headers['x-test-auth'] === 'yes' ? { tenantId: 'test', userId: 'owner' } : null
  });
  const read = () =>
    app.inject({ url: '/api/v1/automation-tasks', headers: { 'x-test-auth': 'yes' } });
  try {
    expect((await app.inject('/api/v1/automation-tasks')).statusCode).toBe(401);
    expect(calls).toBe(0);
    expect((await read()).statusCode).toBe(200);
    current = null;
    expect((await read()).statusCode).toBe(503);
    expect(calls).toBe(1);
    current = { available: false } as AutomationHost;
    expect((await read()).statusCode).toBe(503);
    current = owner();
    expect((await read()).statusCode).toBe(200);
    expect(calls).toBe(2);
  } finally {
    await app.close();
  }
});
