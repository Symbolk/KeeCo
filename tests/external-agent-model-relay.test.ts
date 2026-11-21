import { afterEach, expect, it, vi } from 'vitest';
import {
  externalModelRelay,
  type ExternalModelAccess
} from '../packages/plugins/src/modules/external-agents/model-relay.js';
import { meetsMinimumVersion } from '../packages/plugins/src/modules/external-agents/compatibility.js';
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closes.splice(0).map((close) => close()));
});
const response = () => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode('{"ok":true}'));
      c.close();
    }
  })
});
async function fixture() {
  const authorize = vi.fn(async () => {});
  const call = vi.fn<ExternalModelAccess['call']>(async (request) => {
    await request.validateInput?.(request.signal!);
    return response();
  });
  const stop = new AbortController();
  const relay = await externalModelRelay(
    {
      identifier: 'catalog-reference',
      protocol: 'anthropic.messages',
      contextLength: 200000,
      maxOutputTokens: 8192,
      call
    },
    authorize,
    stop.signal
  );
  closes.push(relay.close);
  const request = (
    overrides: { token?: string; path?: string; body?: unknown; origin?: string } = {}
  ) =>
    fetch(relay.url + (overrides.path ?? '/v1/messages'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': overrides.token ?? relay.token,
        ...(overrides.origin ? { origin: overrides.origin } : {})
      },
      body: JSON.stringify(overrides.body ?? { model: 'keeco-model', messages: [] })
    });
  return { relay, authorize, call, request, stop };
}
it('only forwards the run-scoped model with current resource authorization', async () => {
  const { request, call, authorize } = await fixture();
  expect((await request()).status).toBe(200);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenCalledWith(
    expect.objectContaining({
      protocol: 'anthropic.messages',
      headers: {},
      body: { model: 'keeco-model', messages: [] }
    })
  );
  authorize.mockRejectedValue(new Error('revoked'));
  expect((await request()).status).toBe(403);
  expect(call).toHaveBeenCalledTimes(1);
});
it('rejects foreign credentials, browser origins, model overrides and alternate transports before dispatch', async () => {
  const { request, call } = await fixture();
  expect((await request({ token: 'foreign' })).status).toBe(401);
  expect((await request({ origin: 'https://foreign.example' })).status).toBe(401);
  expect((await request({ body: { model: 'other' } })).status).toBe(403);
  expect((await request({ path: '/v1/chat/completions' })).status).toBe(404);
  expect(call).not.toHaveBeenCalled();
});
it('does not expose other catalog models and stops accepting work after cancellation', async () => {
  const { relay, stop, request, call } = await fixture();
  const models = await fetch(relay.url + '/v1/models', {
    headers: { authorization: `Bearer ${relay.token}` }
  }).then((r) => r.json());
  expect(models.data.map((m: { id: string }) => m.id)).toEqual(['keeco-model']);
  stop.abort();
  expect((await request()).status).toBe(403);
  expect(call).not.toHaveBeenCalled();
});
it('accepts newer application releases without an upper bound and rejects releases below the floor', () => {
  for (const version of ['2026.10.5', '2026.11.0', '2027.1.0', '3000.0.0'])
    expect(meetsMinimumVersion(version, '2026.10.5')).toBe(true);
  for (const version of ['2026.10.4', '2025.99.99', 'unknown', '2026.10', undefined])
    expect(meetsMinimumVersion(version, '2026.10.5')).toBe(false);
  expect(meetsMinimumVersion('3.0.0', '2.1.302')).toBe(true);
});

it('propagates run cancellation into an in-flight model request', async () => {
  const { request, call, stop } = await fixture();
  call.mockImplementation(
    async (input) =>
      new Promise((_resolve, reject) => {
        input.signal!.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true
        });
      })
  );
  const pending = request();
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  stop.abort();
  expect((await pending).status).toBe(403);
  expect(call.mock.calls[0]![0].signal?.aborted).toBe(true);
});
