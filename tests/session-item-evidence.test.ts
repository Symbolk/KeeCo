import { describe, expect, it, vi } from 'vitest';
import { SessionEvidenceReader } from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

describe('lightweight Session item evidence', () => {
  it('returns exact selected metadata with no body and fingerprints omitted fields', async () => {
    const f = await evidenceFixture();
    const row = f.core.items.get('session')![0]!;
    row.payload = { ...f.fold.payload, body: 'PRIVATE_BODY'.repeat(10_000) };
    const before = await f.store.readItemEvidence(f.scope, 'session', [
      f.evidence.reference,
      f.evidence.reference,
      'missing'
    ]);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      itemId: f.evidence.reference,
      payload: f.fold.payload,
      revision: 1
    });
    expect(JSON.stringify(before)).not.toContain('PRIVATE_BODY');
    expect(JSON.stringify(before).length).toBeLessThan(1000);
    expect(await f.store.readItemEvidence(f.scope, 'session', [])).toEqual([]);
    await expect(
      f.store.readItemEvidence({ tenantId: 'other' }, 'session', [f.evidence.reference])
    ).rejects.toThrow();
    // Even corruption bypassing fold's revision increment must be detected.
    row.payload = { ...f.fold.payload, body: 'different' };
    const after = await f.store.readItemEvidence(f.scope, 'session', [f.evidence.reference]);
    expect(after[0]!.revision).toBe(before[0]!.revision);
    expect(after[0]!.fingerprint).not.toBe(before[0]!.fingerprint);
  });

  it.each(['light', 'fallback'] as const)(
    'uses %s reads without losing drift or membership checks',
    async (mode) => {
      const f = await evidenceFixture();
      const listItems = vi.spyOn(f.store, 'listItems');
      const readItemEvidence = vi.spyOn(f.store, 'readItemEvidence');
      const reader = new SessionEvidenceReader({
        store:
          mode === 'light'
            ? f.store
            : {
                getSession: f.store.getSession.bind(f.store),
                listMemberships: f.store.listMemberships.bind(f.store),
                listItems: f.store.listItems.bind(f.store)
              },
        messages: f.messages,
        authorizeSources: async (run, evidence) =>
          Promise.all(evidence.map((entry) => f.authorizeSource(run, entry)))
      });
      expect(await reader.read(f.run, f.evidence.reference, f.evidence.digest)).toEqual(f.evidence);
      expect(mode === 'light' ? readItemEvidence : listItems).toHaveBeenCalledTimes(2);
      expect(mode === 'light' ? listItems : readItemEvidence).not.toHaveBeenCalled();
      f.authorizeSource.mockImplementationOnce(async () => {
        f.core.items.get('session')![0]!.payload = { ...f.fold.payload, hiddenBody: 'changed' };
        return true;
      });
      await expect(reader.read(f.run, f.evidence.reference, f.evidence.digest)).rejects.toThrow(
        'changed_or_unavailable'
      );
      f.authorizeSource.mockImplementationOnce(async () => {
        f.core.memberships.get('session|human|owner')!.status = 'removed';
        return true;
      });
      await expect(reader.read(f.run, f.evidence.reference, f.evidence.digest)).rejects.toThrow(
        'access_denied'
      );
    }
  );

  it.each(['duplicate', 'foreign', 'unrequested', 'empty-fingerprint'] as const)(
    'rejects %s results from a replacement source adapter',
    async (mode) => {
      const f = await evidenceFixture();
      const rows = await f.store.readItemEvidence(f.scope, 'session', [f.evidence.reference]);
      const item = rows[0]!;
      vi.spyOn(f.store, 'readItemEvidence').mockResolvedValue(
        mode === 'duplicate'
          ? [item, item]
          : [
              {
                ...item,
                ...(mode === 'foreign' ? { sessionId: 'other' } : {}),
                ...(mode === 'unrequested' ? { itemId: 'other' } : {}),
                ...(mode === 'empty-fingerprint' ? { fingerprint: '' } : {})
              }
            ]
      );
      await expect(f.reader.read(f.run, f.evidence.reference, f.evidence.digest)).rejects.toThrow(
        'item_mismatch'
      );
      expect(f.getCall).not.toHaveBeenCalled();
    }
  );
});
