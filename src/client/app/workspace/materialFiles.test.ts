import { expect, it } from 'vitest';
import { groupMaterialFiles, sessionFileKey } from './materialFiles';

it('keeps the newest readable revision across session pages even when an older revision was delivered later', () => {
  const file = { id: 'document:d', source: 'First session', versionRef: 'v10', date: '2026-11-10' };
  const older = { ...file, source: 'Second session', versionRef: 'v2', date: '2026-11-15' };
  const unavailable = { ...file, versionRef: 'v11', access: 'unavailable' as const };
  for (const pages of [
    [file, older, unavailable],
    [unavailable, older, file]
  ]) {
    const rows = groupMaterialFiles(pages);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.versionRef).toBe('v10');
    expect(rows[0]?.source).toContain('Second session');
  }
});

it('recognizes a published attachment by its canonical artifact ID, independently of documents', () => {
  expect(sessionFileKey('artifact:id')).toBe(sessionFileKey('id'));
  expect(sessionFileKey('document:id')).not.toBe(sessionFileKey('id'));
});
