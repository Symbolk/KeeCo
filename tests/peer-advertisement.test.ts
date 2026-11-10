import { EventEmitter } from 'node:events';
import multicastDns from 'multicast-dns';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPeerAdvertisement } from '@keeco/connections';

afterEach(() => vi.useRealTimers());
function harness() {
  const socket = Object.assign(new EventEmitter(), {
    respond: vi.fn((_packet: unknown, callback?: (error?: Error) => void) => callback?.()),
    destroy: vi.fn((callback: () => void) => callback())
  });
  const factory = vi.fn(() => socket as unknown as multicastDns.MulticastDNS);
  return { socket, factory, publisher: createPeerAdvertisement(factory) };
}

describe('restricted device TLS advertisement lifecycle', () => {
  it('publishes only the approved address and port, then withdraws and releases resources', async () => {
    vi.useFakeTimers();
    const h = harness();
    const pending = h.publisher.start('192.0.2.10', 48123);
    h.socket.emit('ready');
    const running = await pending;
    expect(h.factory).toHaveBeenCalledWith({
      interface: '192.0.2.10',
      bind: '0.0.0.0',
      type: 'udp4',
      loopback: false
    });
    const first = h.socket.respond.mock.calls[0]![0] as multicastDns.ResponseOutgoingPacket;
    expect(first.answers?.find((a) => a.type === 'A')).toMatchObject({
      data: '192.0.2.10',
      ttl: 120
    });
    expect(first.answers?.find((a) => a.type === 'SRV')).toMatchObject({ data: { port: 48123 } });
    const wire = JSON.stringify(first);
    expect(wire).not.toMatch(/accountId|certificate|grantId|private|secret/);
    await running.close();
    await running.close();
    expect(h.socket.respond.mock.calls.at(-1)?.[0]).toMatchObject({
      answers: expect.arrayContaining([expect.objectContaining({ type: 'PTR', ttl: 0 })])
    });
    expect(h.socket.destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('reports multicast failure and releases a socket that never becomes ready', async () => {
    vi.useFakeTimers();
    const h = harness();
    const unavailable = vi.fn();
    const pending = h.publisher.start('192.0.2.10', 48123, unavailable);
    const rejection = expect(pending).rejects.toThrow('peer_discovery_unavailable');
    h.socket.emit('warning', new Error('membership denied'));
    await rejection;
    await Promise.resolve();
    expect(unavailable).toHaveBeenCalledOnce();
    expect(h.socket.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds goodbye waiting when the socket cannot acknowledge transmission', async () => {
    vi.useFakeTimers();
    const h = harness();
    const pending = h.publisher.start('192.0.2.10', 48123);
    h.socket.emit('ready');
    const running = await pending;
    h.socket.respond.mockImplementation(() => undefined);
    const close = running.close();
    await vi.advanceTimersByTimeAsync(500);
    await close;
    expect(h.socket.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
