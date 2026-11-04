import Fastify from 'fastify';
import { Context, Service } from '@keeco/cordis';
import type { PluginObject } from '@keeco/plugin-metadata';
import { openComposition } from '@keeco/plugins/composition';
import { expect, it } from 'vitest';
import { registerUIPluginState } from '../apps/api/src/ui-plugin-state.js';
import { registerAutomationRoutes } from '../apps/api/src/automations.js';
import type { AutomationHost } from '@keeco/automation';
declare module '@keeco/cordis' {
  interface Context {
    uiProjectionProbe: ProjectionProbe;
  }
}
class ProjectionProbe extends Service {
  available = true;
  constructor(ctx: Context) {
    super(ctx, 'uiProjectionProbe');
  }
}
it('projects authenticated Loader services, stable identities, closed admission and owner disposal', async () => {
  const app = Fastify();
  const context = new Context();
  const composition = openComposition(context, [{ id: 'ui-probe', name: '@test/ui-probe' }]);
  let owner!: ProjectionProbe;
  const plugin: PluginObject = {
    session: { capabilities: ['probe.read'], plugin: { apply() {} } },
    apply(ctx) {
      owner = new ProjectionProbe(ctx);
    }
  };
  let reads = 0;
  registerUIPluginState(app, {
    authenticated: (r) => r.headers['x-test-auth'] === 'yes',
    snapshot: () => {
      reads++;
      return composition.snapshot();
    }
  });
  try {
    expect((await app.inject('/api/v1/ui-plugins')).statusCode).toBe(401);
    expect(reads).toBe(0);
    const read = () => app.inject({ url: '/api/v1/ui-plugins', headers: { 'x-test-auth': 'yes' } });
    expect((await read()).json().bindings).toEqual([]);
    const fiber = await composition.mount({
      name: '@test/ui-probe',
      plugin,
      projection: { key: 'test.plugin', version: '0.1.0', uiService: 'uiProjectionProbe' }
    });
    const first = await read();
    expect(first.headers['cache-control']).toContain('no-store');
    const generation = first.json().bindings[0].generation;
    expect(generation).toEqual(expect.any(String));
    expect((await read()).json().bindings[0].generation).toBe(generation);
    expect(composition.sessionRegistration('ui-probe')).toBeDefined();
    owner.available = false;
    expect(composition.sessionRegistration('ui-probe')).toBeUndefined();
    expect((await read()).json().bindings[0]).toMatchObject({ active: false, generation: null });
    owner.available = true;
    expect(composition.sessionRegistration('ui-probe')).toBeDefined();
    expect((await read()).json().bindings[0].generation).toBe(generation);
    await fiber.dispose();
    expect((await read()).json().bindings[0]).toMatchObject({ active: false, generation: null });
  } finally {
    await composition.dispose();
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
