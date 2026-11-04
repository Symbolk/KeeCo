import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { createPlatformRuntime } from '../apps/api/src/runtime.js';
import { registerCordisAdmission } from '../apps/api/src/cordis-admission.js';

it('exports runtime warnings to monitor and gates routes when a required platform plugin is lost', async () => {
  const runtime = await createPlatformRuntime(30);
  const app = Fastify({ logger: false });
  registerCordisAdmission(app, () => runtime.healthIssues());
  let admitted = 0;
  app.get('/isolated-capability', async () => {
    admitted++;
    return { ok: true };
  });
  try {
    runtime.context.logger.warn('runtime diagnostic');
    expect(
      runtime.monitor
        .snapshot()
        .events.some(
          (event) =>
            event.level === 'warn' &&
            event.name === 'cordis.warn' &&
            event.message.includes('runtime diagnostic')
        )
    ).toBe(true);
    expect((await app.inject('/isolated-capability')).statusCode).toBe(200);
    // The same shared composition remains the authoritative inventory.
    await runtime.composition.dispose();
    expect(runtime.healthIssues().length).toBeGreaterThan(0);
    const refused = await app.inject('/isolated-capability');
    expect(refused.statusCode).toBe(503);
    expect(refused.json()).toMatchObject({ code: 'runtime_unavailable' });
    expect(admitted).toBe(1);
  } finally {
    await app.close();
    await runtime.close();
  }
});
