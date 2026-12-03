import { afterEach, expect, it, vi } from 'vitest';
import { boundUserTiming, enforceUserTimingBudget } from './userTimingBudget';

type TimingBuffer = Parameters<typeof boundUserTiming>[0];

function createTiming(measures: number) {
  const calls: string[] = [];
  const timing: TimingBuffer = {
    getEntriesByType: () => Array.from({ length: measures }, () => ({}) as PerformanceEntry),
    clearMeasures: () => calls.push('clearMeasures')
  };
  return { calls, timing };
}

function setup(measures: number) {
  const { calls, timing } = createTiming(measures);
  let scheduled: (() => void) | undefined;
  boundUserTiming(timing, (check) => {
    scheduled = check;
  });
  return { calls, run: () => scheduled!() };
}

function setHook(present: boolean) {
  if (present) {
    Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
      configurable: true,
      value: {}
    });
    return;
  }
  Reflect.deleteProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__');
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setHook(false);
});

it('drops the timing window once it exceeds the measure limit', () => {
  const { calls, run } = setup(4000);
  run();
  expect(calls).toEqual(['clearMeasures']);
});

it('leaves a window under the limit intact', () => {
  const { calls, run } = setup(3999);
  run();
  expect(calls).toEqual([]);
});

it('schedules no check without the DevTools hook', () => {
  vi.useFakeTimers();
  enforceUserTimingBudget(createTiming(4000).timing);
  expect(vi.getTimerCount()).toBe(0);
});

it('checks the window every 15 seconds while React measures', () => {
  vi.useFakeTimers();
  setHook(true);
  const { timing } = createTiming(4000);
  const readEntries = vi.spyOn(timing, 'getEntriesByType');
  enforceUserTimingBudget(timing);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(14_999);
  expect(readEntries).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(readEntries).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(15_000);
  expect(readEntries).toHaveBeenCalledTimes(2);
});

it('schedules nothing in a production build', () => {
  vi.useFakeTimers();
  setHook(true);
  vi.stubEnv('DEV', false);
  enforceUserTimingBudget(createTiming(4000).timing);
  expect(vi.getTimerCount()).toBe(0);
});
