import { describe, expect, it } from 'vitest';
import { sessionContentSnapshotSchema } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import {
  sessionToolEvidence,
  sessionContextDisplaySections,
  historyContentDigest
} from '@keeco/agent-runtime';
import { sessionItemEvidence } from '@keeco/plugins/builtin/sessions';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture() {
  const f = await evidenceFixture();
  const reference = `native-call:${f.trace.runId}:${f.trace.callId}`;
  await f.store.foldItemEvent(f.scope, 'session', { ...f.fold, itemId: reference });
  const evidence = sessionToolEvidence([
    {
      ...f.section,
      text: JSON.stringify({ traceReference: reference, trace: f.trace, truncated: false })
    }
  ])[0]!;
  const provenance = {
    version: 'keeco-session-summary-provenance-v1' as const,
    sourceDigest: 'snapshot-original',
    sources: [
      {
        kind: 'tool' as const,
        runId: evidence.runId,
        callId: evidence.callId,
        reference,
        digest: evidence.digest,
        tool: evidence.tool
      }
    ]
  };
  let cursor = 0;
  async function summary(itemId = 'compaction:1', payload: Record<string, unknown> = {}) {
    await f.store.foldItemEvent(f.scope, 'session', {
      itemId,
      kind: 'notice',
      parentItemId: null,
      audience: 'members',
      throughSeq: ++cursor,
      payload: {
        compacted: true,
        automatic: true,
        summary: 'Retained summary',
        throughSeq: 1,
        sourceInputSeq: 1,
        sourceDigest: 'snapshot-original',
        summaryProvenance: provenance,
        ...payload
      },
      now: new Date(1)
    });
    const [item] = await f.store.listItems(f.scope, 'session', {
      afterSeq: -1,
      limit: 2,
      itemIds: [itemId]
    });
    return {
      role: 'summary' as const,
      inputId: null,
      text: String((item!.payload as Record<string, unknown>).summary),
      summarySource: {
        sessionId: 'session',
        itemId,
        fingerprint: sessionItemEvidence(item!).fingerprint
      }
    };
  }
  return { ...f, evidence, provenance, summary };
}

describe('original Session summary evidence', () => {
  it('preserves summary provenance in the strict Session handoff contract', () => {
    const summarySource = {
      sessionId: newEntityId(),
      itemId: 'compaction:1',
      fingerprint: 'view-sha256:original'
    };
    const snapshot = sessionContentSnapshotSchema.parse({
      version: 1,
      resourceKind: 'session',
      resourceId: newEntityId(),
      revision: 1,
      title: 'Original',
      context: [{ role: 'summary', text: 'Original summary', inputId: null, summarySource }]
    });
    expect(snapshot.context[0]).toHaveProperty('summarySource', summarySource);
  });

  it('revalidates original resources when only a summary survives in the sealed snapshot', async () => {
    const f = await fixture();
    const section = await f.summary();
    f.run.input.sessionContext!.sections = [section];
    await expect(f.reader.readSummarySources(f.run, section, () => true)).resolves.toBeUndefined();
    f.authorizeSource.mockResolvedValue(false);
    await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow(
      'session_evidence_source_denied'
    );
    f.authorizeSource.mockResolvedValue(true);
    await expect(f.reader.readSummarySources(f.run, section, () => true)).resolves.toBeUndefined();
  });

  it.each([
    'missing-proof',
    'changed-text',
    'changed-fingerprint',
    'foreign-session',
    'wrong-source-digest',
    'wrong-tool-digest',
    'legacy-automatic'
  ])('refuses %s', async (mode) => {
    const f = await fixture();
    const section = await f.summary();
    if (mode === 'missing-proof') delete (section as { summarySource?: unknown }).summarySource;
    if (mode === 'changed-text') section.text += ' forged';
    if (mode === 'changed-fingerprint') section.summarySource.fingerprint += 'x';
    if (mode === 'foreign-session') section.summarySource.sessionId = 'foreign';
    if (mode === 'wrong-source-digest')
      Object.assign(section, await f.summary('compaction:1', { sourceDigest: 'changed' }));
    if (mode === 'wrong-tool-digest')
      Object.assign(
        section,
        await f.summary('compaction:1', {
          summaryProvenance: {
            ...f.provenance,
            sources: [{ ...f.provenance.sources[0], digest: 'changed' }]
          }
        })
      );
    if (mode === 'legacy-automatic')
      Object.assign(section, await f.summary('compaction:1', { summaryProvenance: undefined }));
    await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow();
  });

  it('recursively checks original summaries and rejects replacement of the same summary item', async () => {
    const f = await fixture();
    const prior = await f.summary();
    const section = await f.summary('compaction:2', {
      summaryProvenance: {
        ...f.provenance,
        sources: [{ kind: 'summary', source: prior.summarySource }]
      }
    });
    await expect(f.reader.readSummarySources(f.run, section, () => true)).resolves.toBeUndefined();
    await f.summary('compaction:1', { summary: 'Replacement' });
    await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow();
  });

  it('checks membership, history floor, caller drift, and summary drift after original source reads', async () => {
    for (const mode of ['floor', 'principal', 'summary', 'membership', 'member-floor']) {
      const f = await fixture();
      const section = await f.summary();
      f.authorizeSource.mockImplementation(async () => {
        if (mode === 'floor') f.run.input.sessionContext!.sourceInputSeq = 2;
        if (mode === 'principal')
          f.run.input.principal = {
            ...f.run.input.principal!,
            subject: { kind: 'user', id: 'other' }
          };
        if (mode === 'membership')
          f.core.memberships.get('session|human|owner')!.status = 'removed';
        if (mode === 'member-floor') {
          const member = f.core.memberships.get('session|human|owner')!;
          member.historyGrant = false;
          member.historyFromInputSeq = 2;
        }
        if (mode === 'summary') await f.summary('compaction:1', { summary: 'replacement' });
        return true;
      });
      await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow();
    }
  });

  it('accepts the exact older canonical presentation but rejects changed original receipt content', async () => {
    const f = await fixture();
    Object.assign(f.trace, { result: { zeta: [{ z: 1, a: 2 }], alpha: 'original' } });
    const digest = historyContentDigest(
      JSON.stringify({
        outcome: 'succeeded',
        result: { alpha: 'original', zeta: [{ a: 2, z: 1 }] }
      })
    );
    const section = await f.summary('compaction:1', {
      summaryProvenance: { ...f.provenance, sources: [{ ...f.provenance.sources[0], digest }] }
    });
    await expect(f.reader.readSummarySources(f.run, section, () => true)).resolves.toBeUndefined();
    Object.assign(f.trace, { result: { zeta: [{ z: 1, a: 3 }], alpha: 'original' } });
    await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow(
      'session_summary_changed_or_unavailable'
    );
  });

  it('bounds the complete proof graph, including its root node', async () => {
    const f = await fixture();
    const sources = Array.from({ length: 511 }, (_, index) => ({
      ...f.provenance.sources[0]!,
      reference: `call:${index}`
    }));
    const allowed = await f.summary('compaction:1', {
      summaryProvenance: { ...f.provenance, sources }
    });
    await expect(f.reader.readSummarySources(f.run, allowed, () => false)).resolves.toBeUndefined();
    sources.push({ ...f.provenance.sources[0]!, reference: 'call:overflow' });
    const overflow = await f.summary('compaction:2', {
      summaryProvenance: { ...f.provenance, sources }
    });
    await expect(f.reader.readSummarySources(f.run, overflow, () => false)).rejects.toThrow(
      'session_summary_provenance_limit'
    );
  });

  it('refuses cancellation and malformed or unsupported original source proofs', async () => {
    const f = await fixture();
    const section = await f.summary();
    const controller = new AbortController();
    controller.abort(new Error('summary-aborted'));
    await expect(
      f.reader.readSummarySources(f.run, section, () => true, controller.signal)
    ).rejects.toThrow('summary-aborted');
    f.authorizeSource.mockResolvedValue('unsupported');
    await expect(f.reader.readSummarySources(f.run, section, () => true)).rejects.toThrow(
      'session_evidence_source_unsupported'
    );
    const malformed = await f.summary('compaction:2', {
      summaryProvenance: { ...f.provenance, sources: [{ kind: 'unknown' }] }
    });
    await expect(f.reader.readSummarySources(f.run, malformed, () => false)).rejects.toThrow(
      'session_summary_provenance_required'
    );
  });

  it('accepts authentic manual summaries without automatic provenance, while keeping proof out of model display', async () => {
    const f = await fixture();
    const section = await f.summary('compaction:1', {
      automatic: undefined,
      summaryProvenance: undefined
    });
    await expect(f.reader.readSummarySources(f.run, section, () => true)).resolves.toBeUndefined();
    expect(sessionContextDisplaySections([section])).toEqual([
      { role: 'summary', inputId: null, text: section.text }
    ]);
  });
});
