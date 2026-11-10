import Fastify from 'fastify';
import { Context } from '@keeco/cordis';
import { MonitorService } from '@keeco/monitor';
import { expect, it } from 'vitest';
import { registerTelemetryRoutes } from '../apps/api/src/telemetry.js';

it('retains only bounded anonymous product samples and refuses arbitrary dimensions', async () => {
  const app = Fastify();
  const monitor = new MonitorService(new Context(), { capacity: 16 });
  registerTelemetryRoutes(app, { monitor });
  const valid = {
    app: 'app',
    kind: 'product_metric',
    name: 'question_wait_ms',
    value: 4000,
    release: ''
  };
  try {
    const post = (payload: object) =>
      app.inject({ method: 'POST', url: '/api/public/v1/telemetry/rum', payload });
    expect((await post(valid)).statusCode).toBe(202);
    expect(monitor.snapshot().events).toHaveLength(1);
    expect(monitor.snapshot().events[0]?.message).toBe(
      'question_wait_ms=4000 on app (browser observation)'
    );
    for (const rejected of [
      { ...valid, sessionId: 'private-identity' },
      { ...valid, text: 'private-content' },
      { ...valid, name: 'arbitrary-name' },
      { ...valid, name: '__proto__' },
      { ...valid, value: -1 },
      { ...valid, value: 0.5 },
      { ...valid, value: 3e12 },
      { ...valid, app: 'admin' },
      { ...valid, name: 'approval_shown', value: 2 },
      { ...valid, name: 'task_interventions', value: 513 },
      { ...valid, name: 'task_abandoned', value: 0 },
      { ...valid, name: 'task_succeeded_reported_problem', value: 2 }
    ])
      expect((await post(rejected)).statusCode).toBe(400);
    expect(monitor.snapshot().events).toHaveLength(1);
    expect(JSON.stringify(monitor.snapshot())).not.toContain('private-');
    for (const [name, value] of [
      ['task_interventions', 0],
      ['task_succeeded', 1],
      ['task_abandoned', 1],
      ['task_succeeded_reported_problem', 1]
    ] as const)
      expect((await post({ ...valid, name, value })).statusCode).toBe(202);
  } finally {
    await app.close();
  }
});
