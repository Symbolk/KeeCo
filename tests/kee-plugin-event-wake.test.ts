import type { Context } from '@keeco/cordis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keeWorkspacePlugin } from '../apps/api/src/kee/plugin.js';

describe('Kee workspace event wake', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('wakes immediately on an inbox change and keeps a fallback timer', async () => {
    vi.useFakeTimers();
    let subscribed = false;
    let trigger!: () => void;
    const store = {
      open: vi.fn(async () => {}),
      recover: vi.fn(async () => {}),
      next: vi.fn(async () => undefined),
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
      logger: { warn: vi.fn() },
      effect: vi.fn((factory: () => () => Promise<void>) => {
        dispose = factory();
      })
    } as unknown as Context;
    const actor = { tenantId: 'tenant', userId: 'user', ownerId: 'owner' };
    const flush = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    await keeWorkspacePlugin(
      store as never,
      async () => actor,
      async () => ''
    ).apply(ctx);
    await flush();
    expect(store.next).toHaveBeenCalledTimes(1);

    trigger();
    await flush();
    expect(store.next).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(store.next).toHaveBeenCalledTimes(3);

    await dispose!();
    trigger();
    await flush();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(store.next).toHaveBeenCalledTimes(3);
  });
});
