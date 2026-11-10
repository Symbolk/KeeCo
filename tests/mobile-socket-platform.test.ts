import { afterEach, describe, expect, it, vi } from 'vitest';
import { mobileSocketDialer } from '../apps/mobile/host/socket-platform.js';
import type { TrustedSocketFacility } from '../apps/mobile/src/trusted-socket.js';
function native() {
  const events: unknown[] = [];
  const calls: Array<{ operation: string; payload: Record<string, unknown> }> = [];
  const facility: TrustedSocketFacility = {
    call(operation, json) {
      const payload = JSON.parse(json) as Record<string, unknown>;
      calls.push({ operation, payload });
      if (operation === 'open') return JSON.stringify({ value: 1 });
      if (operation === 'poll') return JSON.stringify({ value: events.splice(0) });
      if (operation === 'send') events.push({ kind: 'written', writeId: payload.writeId });
      return JSON.stringify({ value: null });
    }
  };
  return { events, calls, owner: mobileSocketDialer(facility) };
}
afterEach(() => vi.useRealTimers());
describe('mobile socket ownership', () => {
  it('drains already received data before a graceful close and acknowledges writes', async () => {
    vi.useFakeTimers();
    const host = native();
    const opening = host.owner.dial('wss://speech.invalid', { headers: {} });
    host.events.push({ kind: 'ready' });
    await vi.advanceTimersByTimeAsync(1);
    const socket = await opening;
    const writing = socket.send(new Uint8Array([1, 2]));
    await vi.advanceTimersByTimeAsync(20);
    await writing;
    const iterator = socket.messages[Symbol.asyncIterator]();
    host.events.push({ kind: 'message', binary: false, data: 'final' }, { kind: 'closed' });
    await vi.advanceTimersByTimeAsync(20);
    expect(await iterator.next()).toEqual({ value: 'final', done: false });
    expect((await iterator.next()).done).toBe(true);
    expect(host.calls.some((call) => call.operation === 'close')).toBe(true);
    host.owner.close();
  });
  it('cancels an opening socket and never keeps a polling job', async () => {
    vi.useFakeTimers();
    const host = native();
    const abort = new AbortController();
    const opening = host.owner.dial('wss://speech.invalid', { headers: {}, signal: abort.signal });
    const failed = expect(opening).rejects.toThrow('socket_cancelled');
    abort.abort();
    await failed;
    host.events.push({ kind: 'ready' });
    await vi.advanceTimersByTimeAsync(20000);
    expect(host.calls.filter((call) => call.operation === 'poll')).toHaveLength(0);
    expect(host.calls.some((call) => call.operation === 'close')).toBe(true);
    host.owner.close();
  });
  it('does not turn an abnormal native close into a successful stream', async () => {
    vi.useFakeTimers();
    const host = native();
    const opening = host.owner.dial('wss://speech.invalid', { headers: {} });
    host.events.push({ kind: 'ready' });
    await vi.advanceTimersByTimeAsync(1);
    const socket = await opening;
    const iterator = socket.messages[Symbol.asyncIterator]();
    const next = iterator.next();
    const failed = expect(next).rejects.toThrow('socket_network');
    host.events.push({ kind: 'error', code: 'network' });
    await vi.advanceTimersByTimeAsync(20);
    await failed;
    host.owner.close();
  });
  it('closes the native job when a consumer leaves the stream early', async () => {
    vi.useFakeTimers();
    const host = native();
    const opening = host.owner.dial('wss://speech.invalid', { headers: {} });
    host.events.push({ kind: 'ready' }, { kind: 'message', binary: false, data: 'partial' });
    await vi.advanceTimersByTimeAsync(1);
    const socket = await opening;
    for await (const message of socket.messages) {
      expect(message).toBe('partial');
      break;
    }
    expect(host.calls.some((call) => call.operation === 'close')).toBe(true);
    host.owner.close();
  });
});
