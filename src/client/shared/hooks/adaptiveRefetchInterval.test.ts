import { describe, expect, it } from 'vitest';
import { adaptiveRefetchInterval } from './adaptiveRefetchInterval';

function makeQuery<T>(data: T, status: 'success' | 'error' | 'pending' = 'success', stamp = 1) {
  return {
    state: {
      data,
      dataUpdatedAt: status === 'error' ? 0 : stamp,
      errorUpdatedAt: status === 'error' ? stamp : 0,
      status
    }
  };
}

describe('adaptiveRefetchInterval', () => {
  it('doubles on unchanged idle polls up to maxMs and resets on changed data', () => {
    const interval = adaptiveRefetchInterval<{ count: number }>({
      activeMs: 5000,
      maxMs: 30_000
    });
    const stable = { count: 1 };
    const q = makeQuery(stable, 'success', 100);
    expect(interval(q)).toBe(5000);
    // Repeated invocation with unchanged stamp (e.g. re-render) must not inflate delay.
    expect(interval(q)).toBe(5000);

    q.state.dataUpdatedAt = 200;
    expect(interval(q)).toBe(10_000);
    q.state.dataUpdatedAt = 300;
    expect(interval(q)).toBe(20_000);
    q.state.dataUpdatedAt = 400;
    expect(interval(q)).toBe(30_000);
    q.state.dataUpdatedAt = 500;
    expect(interval(q)).toBe(30_000);

    q.state.data = { count: 2 };
    q.state.dataUpdatedAt = 600;
    expect(interval(q)).toBe(5000);
  });

  it('pins to activeMs while isActive returns true and backs off on errors', () => {
    const interval = adaptiveRefetchInterval<{ active: boolean }>({
      activeMs: 4000,
      maxMs: 24_000,
      isActive: (d) => Boolean(d?.active)
    });
    const q = makeQuery({ active: true }, 'success', 10);
    expect(interval(q)).toBe(4000);
    q.state.dataUpdatedAt = 20;
    expect(interval(q)).toBe(4000);

    q.state.data = { active: false };
    q.state.dataUpdatedAt = 30;
    expect(interval(q)).toBe(4000);

    q.state.status = 'error';
    q.state.errorUpdatedAt = 40;
    expect(interval(q)).toBe(8000);
  });
});
