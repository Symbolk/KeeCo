import { expect, it, vi } from 'vitest';
import { readDeviceModelResponse } from '../apps/api/src/device-model-stream.js';

const encoder = new TextEncoder();
function response(lines: unknown[], truncate = false) {
  const bytes = encoder.encode(
    lines.map((line) => JSON.stringify(line)).join('\n') + (truncate ? '' : '\n')
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        // Split multibyte characters and frame boundaries as a network may do.
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
        controller.close();
      }
    }),
    { headers: { 'content-type': 'application/x-ndjson; charset=utf-8' } }
  );
}
const options = () => ({
  signal: new AbortController().signal,
  assertCurrent: vi.fn(async () => {}),
  onProgress: vi.fn(),
  onDelta: vi.fn()
});

it('preserves unicode text, reasoning, tools and reset while requiring a final result', async () => {
  const o = options();
  const deltas = [
    { reasoning: '分析资料' },
    { text: '结果' },
    { toolCall: { index: 0, id: 'call', name: 'read', arguments: '{}' } },
    { reset: true }
  ];
  const result = { response: { content: '结果', toolCalls: [] } };
  expect(
    await readDeviceModelResponse(
      response([
        ...deltas.map((delta) => ({ type: 'delta', delta })),
        { type: 'result', data: result }
      ]),
      o
    )
  ).toEqual(result);
  expect(o.onDelta.mock.calls.map((call) => call[0])).toEqual(deltas);
  expect(o.onProgress).toHaveBeenCalledTimes(3);
});

it('rejects a truncated stream instead of returning partial output', async () => {
  await expect(
    readDeviceModelResponse(response([{ type: 'delta', delta: { text: 'partial' } }]), options())
  ).rejects.toThrow('provider_stream_interrupted');
});

it.each(['provider_timeout', 'secret upstream response'])(
  'only forwards allowlisted failure codes (%s)',
  async (code) => {
    await expect(
      readDeviceModelResponse(response([{ type: 'error', code }]), options())
    ).rejects.toThrow(code === 'provider_timeout' ? code : 'connected_model_unavailable');
  }
);

it('rejects revocation before delivering a preview', async () => {
  const o = options();
  o.assertCurrent.mockRejectedValue(new Error('device_access_revoked'));
  await expect(
    readDeviceModelResponse(response([{ type: 'delta', delta: { text: 'private' } }]), o)
  ).rejects.toThrow('device_access_revoked');
  expect(o.onDelta).not.toHaveBeenCalled();
});

it('cancels a stalled body when the caller aborts', async () => {
  const controller = new AbortController(),
    cancel = vi.fn();
  const pending = readDeviceModelResponse(
    new Response(new ReadableStream({ cancel }), {
      headers: { 'content-type': 'application/x-ndjson' }
    }),
    { ...options(), signal: controller.signal }
  );
  controller.abort(new Error('cancelled by user'));
  await expect(pending).rejects.toThrow('cancelled by user');
  expect(cancel).toHaveBeenCalledOnce();
});

it('rejects oversized JSON responses and releases the reader', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(4_000_001));
    },
    cancel
  });
  await expect(readDeviceModelResponse(new Response(body), options())).rejects.toThrow(
    'connected_model_response_too_large'
  );
  expect(cancel).toHaveBeenCalledOnce();
});
