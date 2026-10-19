import { describe, expect, it } from 'vitest';
import {
  ConnectionSupervisor,
  type ConnectionTransportPort
} from '@keeco/plugins/builtin/connections/devices';

/**
 * Connection supervisor (EC-03b 连接恢复, protocol §3 Bound↔Reachable) —
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 * Pure logic with an injected clock and transport: no real timers, no HTTP.
 */

interface Call {
  readonly kind: 'lease' | 'release';
  readonly token?: string;
  readonly connectionId?: string;
}

describe('ConnectionSupervisor', () => {
  const harness = (
    overrides: {
      lease?: (token: string, connectionId: string) => Promise<boolean>;
      readToken?: () => string | null;
    } = {}
  ) => {
    const calls: Call[] = [];
    let now = 0;
    let token = 'acs-first-token';
    const transport: ConnectionTransportPort = {
      lease: overrides.lease
        ? async ({ token: t, connectionId }) => {
            calls.push({ kind: 'lease', token: t, connectionId });
            return overrides.lease!(t, connectionId);
          }
        : async ({ token: t, connectionId }) => {
            calls.push({ kind: 'lease', token: t, connectionId });
            return true;
          },
      release: async (connectionId) => {
        calls.push({ kind: 'release', connectionId });
      }
    };
    const reconnected: number[] = [];
    const supervisor = new ConnectionSupervisor({
      transport,
      connectionId: 'conn-test',
      readToken: overrides.readToken ?? (() => token),
      renewIntervalMs: 30_000,
      onReconnected: () => reconnected.push(now),
      now: () => now
    });
    return {
      calls,
      reconnected,
      supervisor,
      advance: (ms: number) => {
        now += ms;
      },
      setToken: (next: string) => {
        token = next;
      }
    };
  };

  it('starts bound, unleased, never-leased', () => {
    const { supervisor } = harness();
    const observation = supervisor.observe();
    expect(observation.phase).toBe('bound');
    expect(observation.leased).toBe(false);
    expect(observation.stallReason).toBe('never-leased');
    expect(observation.attempts).toBe(0);
    expect(observation.lastConfirmedAt).toBeNull();
  });

  it('confirms a lease as the initial connect without a reconnected event', async () => {
    const { supervisor, calls, reconnected } = harness();
    const observation = await supervisor.tick();
    expect(observation.phase).toBe('reachable');
    expect(observation.leased).toBe(true);
    expect(observation.lastConfirmedAt).toBe(0);
    expect(reconnected).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('throttles ticks inside the renewal interval to one transport call', async () => {
    const { supervisor, calls } = harness();
    await supervisor.tick();
    const throttled = await supervisor.tick(); // same instant
    expect(throttled.leased).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('renews after the interval and re-reads the token each attempt', async () => {
    const { supervisor, calls, advance, setToken } = harness();
    await supervisor.tick();
    advance(30_000);
    setToken('acs-rotated-token');
    await supervisor.tick();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.token).toBe('acs-rotated-token');
  });

  it('reports unreachable on transport failure and never concludes about the credential', async () => {
    const { supervisor } = harness({
      lease: async () => {
        throw new Error('channel down');
      }
    });
    const failed = await supervisor.tick();
    expect(failed.phase).toBe('bound');
    expect(failed.leased).toBe(false);
    expect(failed.stallReason).toBe('unreachable');
    expect(failed.attempts).toBe(1);
  });

  it('fires exactly one reconnected event on recovery after failures', async () => {
    let fail = true;
    const { supervisor, advance, reconnected } = harness({
      lease: async () => {
        if (fail) throw new Error('channel down');
        return true;
      }
    });
    await supervisor.tick(); // failure 1
    advance(30_000);
    await supervisor.tick(); // failure 2
    expect(reconnected).toHaveLength(0);

    fail = false;
    advance(30_000);
    const recovered = await supervisor.tick();
    expect(recovered.phase).toBe('reachable');
    expect(recovered.attempts).toBe(0);
    expect(reconnected).toHaveLength(1);

    // A later clean renewal is not another reconnection.
    advance(30_000);
    await supervisor.tick();
    expect(reconnected).toHaveLength(1);
  });

  it('treats a server-answered false as not-leased, not unreachable', async () => {
    const { supervisor } = harness({ lease: async () => false });
    const declined = await supervisor.tick();
    expect(declined.phase).toBe('bound');
    expect(declined.stallReason).toBe('not-leased');
    expect(declined.attempts).toBe(1);
  });

  it('skips the transport when no token is available', async () => {
    const { supervisor, calls } = harness({ readToken: () => null });
    const observation = await supervisor.tick();
    expect(observation.stallReason).toBe('not-leased');
    expect(calls).toHaveLength(0);
  });

  it('runs at most one lease attempt concurrently', async () => {
    let releaseGate: (() => void) | undefined;
    const { supervisor, calls } = harness({
      lease: () =>
        new Promise<boolean>((resolve) => {
          releaseGate = () => resolve(true);
        })
    });
    const first = supervisor.tick();
    const second = supervisor.tick(); // in flight ⇒ no second call
    expect(calls).toHaveLength(1);
    releaseGate?.();
    expect((await first).leased).toBe(true);
    expect((await second).leased).toBe(true); // throttled copy of the same state
    expect(calls).toHaveLength(1);
  });

  it('does not resurrect a closed connection when a pending lease succeeds late', async () => {
    let finish!: (value: boolean) => void;
    const { supervisor, calls, reconnected } = harness({
      lease: () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    });
    const renewal = supervisor.tick();
    await supervisor.close();
    finish(true);
    expect(await renewal).toMatchObject({ phase: 'bound', leased: false, stallReason: 'released' });
    expect(reconnected).toEqual([]);
    expect(calls.filter((call) => call.kind === 'release')).toHaveLength(2);
  });

  it('releases once on close and freezes at bound/released', async () => {
    const { supervisor, calls, advance } = harness();
    await supervisor.tick();
    advance(30_000);
    const closed = await supervisor.close();
    expect(closed.phase).toBe('bound');
    expect(closed.stallReason).toBe('released');
    expect(calls.filter((call) => call.kind === 'release')).toHaveLength(1);

    await supervisor.close(); // idempotent
    advance(60_000);
    const after = await supervisor.tick(); // frozen supervisor: no new lease
    expect(after.stallReason).toBe('released');
    expect(calls.filter((call) => call.kind === 'lease')).toHaveLength(1);
  });
});
