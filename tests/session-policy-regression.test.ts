/** Written for US14; all derived readers must use the same history predicate. */
import { describe, expect, it } from 'vitest';
import { contentVisible, contentSourceInputSeq } from '@keeco/session';
describe('derived Session visibility', () => {
  it('does not infer full-history access for a derived item with missing provenance', () => {
    const invited = { audience: 'members' as const, historyFromInputSeq: 10 };
    expect(contentVisible(invited, 'members', null)).toBe(false);
    expect(contentVisible(invited, 'members', 9)).toBe(false);
    expect(contentVisible(invited, 'members', 10)).toBe(true);
    expect(contentVisible(invited, 'owner', 10)).toBe(false);
  });
  it('uses earliest source provenance rather than the latest turn number', () => {
    expect(contentSourceInputSeq({ sourceInputSeq: 2, inputSeq: 20 })).toBe(2);
    expect(contentSourceInputSeq({ text: 'no provenance' })).toBe(null);
  });
});
