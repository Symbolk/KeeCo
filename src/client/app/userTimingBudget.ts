/** React's development performance tracks measure every component on every
 * commit, and User Timing entries have no size limit: an idle session page grew
 * the renderer by about 12 MB/min until the tab crashed. Keep the recent window
 * DevTools needs instead of the whole session. */
const MEASURE_LIMIT = 4000;

const CHECK_INTERVAL_MS = 15_000;

type TimingBuffer = Pick<Performance, 'getEntriesByType' | 'clearMeasures'>;

export function boundUserTiming(timing: TimingBuffer, schedule: (check: () => void) => void): void {
  schedule(() => {
    if (timing.getEntriesByType('measure').length < MEASURE_LIMIT) return;
    // The measure timeline is global; every producer shares this budget.
    timing.clearMeasures();
  });
}

/** Narrows the browser timing buffer to a bounded window while React measures:
 * the dev build tracks components whenever the DevTools hook is installed. */
export function enforceUserTimingBudget(timing: TimingBuffer): void {
  // Production emits no tracks, but the DevTools extension still installs the
  // hook there.
  if (!import.meta.env.DEV) return;
  if (!('__REACT_DEVTOOLS_GLOBAL_HOOK__' in window)) return;
  boundUserTiming(timing, (check) => {
    window.setInterval(check, CHECK_INTERVAL_MS);
  });
}
