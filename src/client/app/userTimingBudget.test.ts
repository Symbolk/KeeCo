import { expect, it } from 'vitest';
import { boundUserTiming } from './userTimingBudget';

function setup(measures: number) {
  const calls: string[] = [];
  let scheduled: (() => void) | undefined;
  const timing = {
    getEntriesByType: () => Array.from({ length: measures }, () => ({}) as PerformanceEntry),
    clearMarks: () => calls.push('clearMarks'),
    clearMeasures: () => calls.push('clearMeasures')
  };
  boundUserTiming(timing, (check) => {
    scheduled = check;
  });
  return { calls, run: () => scheduled!() };
}

it('drops the timing window once it exceeds the measure limit', () => {
  const { calls, run } = setup(4000);
  run();
  expect(calls).toEqual(['clearMarks', 'clearMeasures']);
});

it('leaves a window under the limit intact', () => {
  const { calls, run } = setup(3999);
  run();
  expect(calls).toEqual([]);
});
