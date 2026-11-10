import { describe, expect, it } from 'vitest';

import {
  expectedAcceptanceIds,
  missingAcceptanceIds,
  missingSupplementIds,
  selectItems,
  skippedTestCount,
  unguardedSupplementIds,
  validateMatrix,
  type MatrixItem
} from '../scripts/acceptance/edge-cloud-matrix.mjs';

/**
 * Edge-cloud acceptance matrix runner (A05).
 *
 * The runner decides what counts as a complete, honest acceptance batch:
 * coverage of the published 101 base items plus the guarded supplements,
 * skip-is-never-a-pass parsing, and selection. A silent regression in these
 * helpers would let a partial or skipped batch report green, so the rules are
 * pinned here. Sources only — nothing in this file runs during development.
 */

function item(id: string, overrides: Partial<MatrixItem> = {}): MatrixItem {
  return {
    id,
    title: `title ${id}`,
    owner: 'A05',
    kind: 'test',
    command: ['node', '-e', '0'],
    ...overrides
  };
}

describe('acceptance: edge-cloud matrix coverage', () => {
  it('pins the published 101 base ids by group', () => {
    const ids = expectedAcceptanceIds();
    expect(ids).toHaveLength(101);
    const count = (prefix: string) => ids.filter((id) => id.startsWith(prefix)).length;
    expect([count('I'), count('H'), count('R'), count('S'), count('U')]).toEqual([
      19, 28, 24, 26, 4
    ]);
  });

  it('names every missing base id instead of letting extras compensate', () => {
    const missing = missingAcceptanceIds([item('I01'), item('E-CVIEW')]);
    expect(missing).toHaveLength(100);
    expect(missing).not.toContain('I01');
  });

  it('checks the published supplements too', () => {
    expect(missingSupplementIds([])).toContain('R50');
    expect(missingSupplementIds([])).toContain('R51');
    expect(unguardedSupplementIds([item('R25'), item('R44'), item('R51')])).toEqual([]);
    expect(missingSupplementIds([item('E-MBIND'), item('E-CVIEW')])).not.toContain('E-MBIND');
    expect(missingSupplementIds([])).toContain('E-MBIND');
  });

  it('reports a supplement it does not guard yet', () => {
    expect(unguardedSupplementIds([item('E-CVIEW'), item('E-NEW')])).toEqual(['E-NEW']);
    expect(unguardedSupplementIds([item('E-MBIND')])).toEqual([]);
    // Base ids are covered by the group counts, not by the supplement list.
    expect(unguardedSupplementIds([item('I01')])).toEqual([]);
  });

  it('selects only the requested ids and passes everything through without a filter', () => {
    const items = [item('I01'), item('H02'), item('E-CVIEW')];
    expect(selectItems(items, null)).toBe(items);
    expect(selectItems(items, ['H02']).map((entry) => entry.id)).toEqual(['H02']);
  });
});

describe('acceptance: matrix validation', () => {
  it('accepts a complete, well-formed item', () => {
    expect(validateMatrix({ version: 1, items: [item('I01')] })).toEqual([]);
  });

  it('rejects a malformed or ambiguous matrix', () => {
    const problems = validateMatrix({
      version: 1,
      items: [
        { id: 'I01', title: 't', owner: 'A05', kind: 'test', command: [] },
        item('I01'),
        item('H02', { kind: 'blocked' }),
        item('S01', { owner: 'A9' })
      ]
    });
    expect(problems.some((problem) => problem.includes('command must be'))).toBe(true);
    expect(problems.some((problem) => problem.includes('duplicated'))).toBe(true);
    expect(problems.some((problem) => problem.includes('blocker is required'))).toBe(true);
    expect(problems.some((problem) => problem.includes('owner must be'))).toBe(true);
  });

  it('refuses a matrix that is not an object with items', () => {
    expect(validateMatrix(null)).toEqual(['the matrix must be a JSON object']);
    expect(validateMatrix({ version: 1, items: [] })).toContain('items must be a non-empty array');
    expect(validateMatrix({ version: 2, items: [item('I01')] })).toContain('version must be 1');
  });
});

describe('acceptance: skip is never a pass', () => {
  it('counts skipped tests from the vitest summary, ANSI or not', () => {
    expect(skippedTestCount('Tests  12 skipped (12)')).toBe(12);
    expect(skippedTestCount('      Tests  1 failed | 2 skipped | 10 passed (13)')).toBe(2);
    expect(skippedTestCount('\u001b[31mTests\u001b[0m  \u001b[33m3 skipped\u001b[0m (3)')).toBe(3);
    expect(skippedTestCount('Tests  9 passed (9)')).toBe(0);
    expect(skippedTestCount('Test Files  1 skipped (1)')).toBe(0);
    expect(skippedTestCount(undefined)).toBe(0);
  });
});
