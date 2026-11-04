import { expect, it, vi } from 'vitest';
import { DeviceWindowRenewal } from '../apps/mobile/host/device-window-renewal.js';

it('renews only after current authority is validated and stops when validation fails', async () => {
  vi.useFakeTimers();
  const events: string[] = [];
  let allowed = true;
  const window = new DeviceWindowRenewal({
    validate: async () => {
      events.push('validate');
      if (!allowed) throw new Error('revoked');
      return 4;
    },
    renew: (fence) => {
      events.push(`renew:${fence}`);
    },
    stop: () => {
      events.push('stop');
    }
  });
  try {
    window.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(events).toEqual(['validate', 'renew:4']);
    allowed = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(events).toEqual(['validate', 'renew:4', 'validate', 'stop']);
    await vi.advanceTimersByTimeAsync(20000);
    expect(events.filter((e) => e === 'stop')).toHaveLength(1);
  } finally {
    window.dispose();
    vi.useRealTimers();
  }
});

it('does not renew after disposal even when validation resolves late', async () => {
  vi.useFakeTimers();
  let finish!: (fence: number) => void;
  const renew = vi.fn(),
    stop = vi.fn();
  const window = new DeviceWindowRenewal({
    validate: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    renew,
    stop
  });
  try {
    window.start();
    await vi.advanceTimersByTimeAsync(5000);
    window.dispose();
    finish(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(renew).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  } finally {
    window.dispose();
    vi.useRealTimers();
  }
});

it('never overlaps a slow authority read or self-renews the original execution lease', async () => {
  vi.useFakeTimers();
  let finish!: (fence: number) => void;
  const validate = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        finish = resolve;
      })
  );
  const renew = vi.fn();
  const window = new DeviceWindowRenewal({ validate, renew, stop() {} });
  try {
    window.start();
    await vi.advanceTimersByTimeAsync(40000);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(renew).not.toHaveBeenCalled();
    finish(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).not.toHaveBeenCalled(); // Slow validation cannot resurrect a native 15 s lease.
  } finally {
    window.dispose();
    vi.useRealTimers();
  }
});
