import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeCollaborationEvents } from '@keeco/plugins/builtin/sessions/client/api/collaborationChannel';
import { setActiveTenantScope } from '@keeco/shared/api/tenantScope';

class Socket extends EventTarget {
  static instances: Socket[] = [];
  close = vi.fn();
  constructor(
    public url: string,
    public protocol: string
  ) {
    super();
    Socket.instances.push(this);
  }
  emit(sequence: number, type = 'collaborator.joined') {
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          eventId: `event-${sequence}`,
          collaborationId: 'c1',
          sequence,
          type,
          actor: { type: 'human', id: 'u1' },
          payload: {},
          occurredAt: '2026-09-05T12:00:00Z'
        })
      })
    );
  }
}
const stops: Array<() => void> = [];
beforeEach(() => {
  Socket.instances = [];
  vi.stubGlobal('WebSocket', Socket);
  setActiveTenantScope(null);
  vi.useFakeTimers();
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setActiveTenantScope(null);
});

describe('collaboration workspace event delivery', () => {
  it('delivers each event to every view through one socket without a shared storage cursor', () => {
    sessionStorage.setItem('tlaic.collaboration-channel.cursor.c1', '900');
    const people = vi.fn(),
      memory = vi.fn();
    stops.push(
      subscribeCollaborationEvents('c1', people),
      subscribeCollaborationEvents('c1', memory)
    );
    expect(Socket.instances).toHaveLength(1);
    const socket = Socket.instances[0]!;
    expect(new URL(socket.url).searchParams.get('afterSequence')).toBe('0');
    socket.emit(1);
    socket.emit(1);
    socket.emit(2);
    expect(people).toHaveBeenCalledTimes(2);
    expect(memory).toHaveBeenCalledTimes(2);
    stops[0]!();
    socket.emit(3);
    expect(people).toHaveBeenCalledTimes(2);
    expect(memory).toHaveBeenCalledTimes(3);
    expect(socket.close).not.toHaveBeenCalled();
    sessionStorage.clear();
  });
  it('resumes from the delivered cursor and refreshes read models after reconnect', () => {
    const handler = vi.fn(),
      sync = vi.fn();
    stops.push(subscribeCollaborationEvents('c1', handler, sync));
    const socket = Socket.instances[0]!;
    socket.dispatchEvent(new Event('open'));
    socket.emit(7);
    socket.dispatchEvent(new CloseEvent('close', { code: 1006 }));
    vi.advanceTimersByTime(250);
    const resumed = Socket.instances[1]!;
    expect(new URL(resumed.url).searchParams.get('afterSequence')).toBe('7');
    resumed.dispatchEvent(new Event('open'));
    resumed.emit(7);
    resumed.emit(8);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(2);
  });
  it('does not let one failing consumer swallow another consumer or advance replay', () => {
    const first = vi.fn().mockImplementationOnce(() => {
      throw Error('render failed');
    });
    const second = vi.fn();
    stops.push(
      subscribeCollaborationEvents('c1', first),
      subscribeCollaborationEvents('c1', second)
    );
    const socket = Socket.instances[0]!;
    socket.emit(1);
    socket.emit(2); // Frames already queued on the failed connection must wait for replay.
    expect(second).toHaveBeenCalledTimes(1);
    expect(socket.close).toHaveBeenCalledWith(1011, expect.any(String));
    socket.dispatchEvent(new CloseEvent('close', { code: 1011 }));
    vi.advanceTimersByTime(250);
    expect(new URL(Socket.instances[1]!.url).searchParams.get('afterSequence')).toBe('0');
    Socket.instances[1]!.emit(1);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(1);
    Socket.instances[1]!.emit(2);
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).toHaveBeenCalledTimes(2);
  });
  it('isolates tenants and suppresses old-scope frames', () => {
    const first = vi.fn(),
      second = vi.fn();
    setActiveTenantScope('tenant-a');
    stops.push(subscribeCollaborationEvents('c1', first));
    setActiveTenantScope('tenant-b');
    stops.push(subscribeCollaborationEvents('c1', second));
    expect(Socket.instances).toHaveLength(2);
    Socket.instances[0]!.emit(1);
    Socket.instances[1]!.emit(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(new URL(Socket.instances[1]!.url).searchParams.get('tid')).toBe('tenant-b');
  });
  it('isolates refresh failures and makes disposal idempotent', () => {
    const secondSync = vi.fn();
    const first = subscribeCollaborationEvents('c1', vi.fn(), () => {
      throw Error('view unavailable');
    });
    const second = subscribeCollaborationEvents('c1', vi.fn(), secondSync);
    stops.push(first, second);
    const socket = Socket.instances[0]!;
    socket.dispatchEvent(new Event('open'));
    expect(secondSync).toHaveBeenCalledOnce();
    first();
    first();
    expect(socket.close).not.toHaveBeenCalled();
    second();
    second();
    expect(socket.close).toHaveBeenCalledTimes(1);
  });
  it('ignores malformed frames and stops reconnecting after access revocation or disposal', () => {
    const handler = vi.fn();
    const stop = subscribeCollaborationEvents('c1', handler);
    stops.push(stop);
    const socket = Socket.instances[0]!;
    socket.dispatchEvent(
      new MessageEvent('message', { data: '{"sequence":40,"collaborationId":"c1"}' })
    );
    socket.emit(-1);
    socket.emit(Number.MAX_SAFE_INTEGER + 1);
    socket.emit(1);
    expect(handler).toHaveBeenCalledTimes(1);
    socket.dispatchEvent(new CloseEvent('close', { code: 1008 }));
    vi.advanceTimersByTime(60_000);
    expect(Socket.instances).toHaveLength(1);
    stop();
    stops.push(subscribeCollaborationEvents('c1', handler));
    expect(new URL(Socket.instances[1]!.url).searchParams.get('afterSequence')).toBe('0');
  });
});
