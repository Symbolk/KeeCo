import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { registerUsageStatisticsRoutes } from '../apps/api/src/usage-statistics.js';
import type { UsageStatisticsStore } from '../apps/api/src/storage/usage-statistics-store.js';

/**
 * The month query parameter must be a real calendar month. A loose \d{2}
 * accepted 2026-13 / 2026-00, built an Invalid Date and threw on toISOString,
 * turning a bad request into a 500. The gate now answers 400 before the store
 * is touched; valid months still reach the snapshot.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function build() {
  const app = Fastify({ logger: false });
  cleanup.push(() => app.close());
  const snapshot = vi.fn(async () => ({ ok: true }));
  registerUsageStatisticsRoutes(app, {
    store: { snapshot } as unknown as UsageStatisticsStore,
    resolveActor: () => ({ id: 'user-1', tenantId: 'local' }),
    authorize: async () => true,
    authorizePlatform: async () => true
  });
  return { app, snapshot };
}

it.each(['2026-13', '2026-00', '2026-1', 'abc', '2026/01'])(
  'rejects invalid month %s with 400 before the store is touched',
  async (month) => {
    const { app, snapshot } = build();
    const response = await app.inject({ url: `/api/self/v1/usage/statistics?month=${month}` });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_month');
    expect(snapshot).not.toHaveBeenCalled();
  }
);

it('accepts a real month and reaches the snapshot', async () => {
  const { app, snapshot } = build();
  const response = await app.inject({ url: '/api/self/v1/usage/statistics?month=2026-01' });
  expect(response.statusCode).toBe(200);
  expect(snapshot).toHaveBeenCalledOnce();
});
