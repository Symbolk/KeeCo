import type { Context } from '@keeco/cordis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keeWorkspacePlugin } from '../apps/api/src/kee/plugin.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function harness() {
  let subscribed = false;
  let trigger = () => {};
  const next = vi.fn(async (): Promise<string | undefined> => undefined);
  const warn = vi.fn();
  const store = {
    open: vi.fn(async () => {}),
    recover: vi.fn(async () => {}),
    next,
    onInboxChange: vi.fn((wake: () => void) => {
      subscribed = true;
      trigger = () => {
        if (subscribed) wake();
      };
      return () => {
        subscribed = false;
      };
    })
  };
  let dispose: (() => Promise<void>) | undefined;
  const ctx = {
    logger: { warn },
    effect: vi.fn((factory: () => () => Promise<void>) => {
      dispose = factory();
    })
  } as unknown as Context;
  const actor = { tenantId: 'tenant', userId: 'user', ownerId: 'owner' };
  const flush = async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  };
  const start = () =>
    keeWorkspacePlugin(
      store as never,
      async () => actor,
      async () => ''
    ).apply(ctx);
  return {
    next,
    warn,
    flush,
    start,
    trigger: () => trigger(),
    dispose: () => dispose!()
  };
}

describe('Kee workspace event wake', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('wakes immediately on an inbox change and keeps a fallback timer', async () => {
    vi.useFakeTimers();
    const { next, flush, start, trigger, dispose } = harness();

    await start();
    await flush();
    expect(next).toHaveBeenCalledTimes(1);

    trigger();
    await flush();
    expect(next).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(next).toHaveBeenCalledTimes(3);

    await dispose();
    trigger();
    await flush();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(next).toHaveBeenCalledTimes(3);
  });

  it('re-arms the fallback from the wake instead of firing on the old deadline', async () => {
    vi.useFakeTimers();
    const { next, flush, start, trigger } = harness();

    await start();
    await flush();
    expect(next).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(20_000);
    trigger();
    await flush();
    expect(next).toHaveBeenCalledTimes(2);

    // 29 s after start, 9 s after the wake: the original timer would have fired
    // 10 s ago. It must have been replaced, not merely left armed.
    await vi.advanceTimersByTimeAsync(9_000);
    expect(next).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(22_000);
    expect(next).toHaveBeenCalledTimes(3);
  });

  it('re-reads the inbox when a commit lands while the drain is mid-read', async () => {
    vi.useFakeTimers();
    const { next, flush, start, trigger } = harness();
    const pending = deferred<string | undefined>();
    next.mockImplementationOnce(() => pending.promise);

    await start();
    await flush();
    expect(next).toHaveBeenCalledTimes(1);

    // A commit arrives after next() was issued but before it resolved.
    trigger();
    expect(next).toHaveBeenCalledTimes(1);
    pending.resolve(undefined);
    await flush();

    expect(next).toHaveBeenCalledTimes(2);
  });

  it('stops without another pass when disposed during an active drain', async () => {
    vi.useFakeTimers();
    const { next, warn, flush, start, trigger, dispose } = harness();
    const pending = deferred<string | undefined>();
    next.mockImplementationOnce(() => pending.promise);

    await start();
    await flush();
    expect(next).toHaveBeenCalledTimes(1);

    const disposal = dispose();
    trigger();
    pending.resolve(undefined);
    await disposal;
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(next).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
