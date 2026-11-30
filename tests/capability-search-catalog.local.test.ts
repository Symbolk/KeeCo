import { expect, it } from 'vitest';
// @ts-expect-error The standalone acceptance report is plain Node ESM.
import { inspectCapabilitySearchCatalog } from '../scripts/acceptance/capability-search-catalog.mjs';

it('keeps purpose search accurate and bounded against the mounted builtin catalog', async () => {
  const report = await inspectCapabilitySearchCatalog();
  expect(report.operations).toBeGreaterThan(200);
  expect(report.hits / report.queries, JSON.stringify(report.results)).toBeGreaterThanOrEqual(0.95);
  expect(report.meanLoadedBytes).toBeLessThanOrEqual(10_000);
  expect(report.results.every((row: { deterministic: boolean }) => row.deterministic)).toBe(true);
}, 120_000);
