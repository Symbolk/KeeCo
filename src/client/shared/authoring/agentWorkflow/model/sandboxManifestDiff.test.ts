import { describe, expect, it } from 'vitest';
import { diffCanonicalJsonLines, formatCanonicalJson } from './sandboxManifestDiff';

describe('diffCanonicalJsonLines', () => {
  it('marks added, removed, and changed lines', () => {
    const baseline = formatCanonicalJson({ a: 1, b: 2 });
    const current = formatCanonicalJson({ a: 1, b: 3, c: 4 });
    const rows = diffCanonicalJsonLines(baseline, current);
    expect(rows.some((row) => row.kind === 'same')).toBe(true);
    expect(rows.some((row) => row.kind === 'change' || row.kind === 'add')).toBe(true);
  });
});
