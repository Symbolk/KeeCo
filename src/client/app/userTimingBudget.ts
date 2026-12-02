/** React's development performance tracks measure every component on every
 * commit, and User Timing entries have no size limit: an idle session page grew
 * the renderer by about 12 MB/min until the tab crashed. Keep the recent window
 * DevTools needs instead of the whole session. */
const MEASURE_LIMIT = 4000;

export function boundUserTiming(
  timing: Pick<Performance, 'getEntriesByType' | 'clearMarks' | 'clearMeasures'>,
  schedule: (check: () => void) => void
): void {
  schedule(() => {
    if (timing.getEntriesByType('measure').length < MEASURE_LIMIT) return;
    timing.clearMarks();
    timing.clearMeasures();
  });
}

/** Narrows the browser timing buffer to a bounded window when it is in use. */
export function enforceUserTimingBudget(
  timing: Pick<Performance, 'getEntriesByType' | 'clearMarks' | 'clearMeasures'>
): void {
  if (!('__REACT_DEVTOOLS_GLOBAL_HOOK__' in window)) return;
  boundUserTiming(timing, (check) => {
    window.setInterval(check, 15_000);
  });
}
