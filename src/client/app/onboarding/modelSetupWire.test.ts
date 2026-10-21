import { afterEach, expect, it, vi } from 'vitest';
import { saveModelSetup, type SetupProgress } from './modelSetup';

afterEach(() => vi.restoreAllMocks());

it('carries authoritative IDs through the real API envelopes and reuses writes after a failed default save', async () => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let failed = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const path = String(url).split('?')[0];
    const body = JSON.parse(String(options?.body));
    calls.push({ path, body });
    if (path === '/api/self/v1/maas/providers')
      return Response.json({ data: { id: 'provider-from-server' } });
    if (path === '/api/self/v1/maas/providers/update')
      return Response.json({ data: { id: 'provider-from-server' } });
    if (path.endsWith('test-connection')) {
      expect(body.providerId).toBe('provider-from-server');
      return Response.json({ data: { status: 'passed' } });
    }
    if (path === '/api/self/v1/maas/models' || path === '/api/self/v1/maas/models/update') {
      expect(body.providerId).toBe('provider-from-server');
      return Response.json({ data: { id: 'model-from-server' } });
    }
    if (path.endsWith('model-preference/update')) {
      expect(body.defaultModelId).toBe('model-from-server');
      if (!failed) {
        failed = true;
        return Response.json({ error: { code: 'save_failed' } }, { status: 400 });
      }
      return Response.json({ data: body });
    }
    throw Error(`Unexpected path: ${path}`);
  });
  const values = {
    name: 'My model',
    baseUrl: 'https://example.test/v1',
    apiKey: 'synthetic-key',
    upstreamModelId: 'model',
    protocol: 'openai.chat' as const
  };
  const progress: SetupProgress = { providerKey: 'setup' };
  await expect(saveModelSetup(values, progress, vi.fn())).rejects.toThrow();
  expect(progress).toEqual({
    providerKey: 'setup',
    providerId: 'provider-from-server',
    modelId: 'model-from-server'
  });
  await saveModelSetup(values, progress, vi.fn());
  expect(calls.filter((call) => call.path === '/api/self/v1/maas/providers')).toHaveLength(1);
  expect(calls.filter((call) => call.path === '/api/self/v1/maas/models')).toHaveLength(1);
  expect(calls.filter((call) => call.path.endsWith('/update'))).toHaveLength(4);
});
