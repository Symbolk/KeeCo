import { describe, expect, it, vi } from 'vitest';
import { readSessionArtifactContext } from '@keeco/execution-plane';
import type { SessionResourceLink } from '@keeco/contracts';

const link = (resourceId: string, versionRef: string, sourceInputSeq = 1): SessionResourceLink => ({
  linkId: `${resourceId}:${versionRef}`,
  resourceId,
  versionRef,
  sessionId: 'session',
  sourceRef: 'actual-call',
  relation: 'artifact_delivery',
  audience: 'members',
  sourceInputSeq,
  linkedAt: `2026-10-03T00:00:0${versionRef === 'v2' ? 2 : 1}Z`,
  unlinkedAt: null
});
const scope = { tenantId: 'tenant' };
const actor = { type: 'human' as const, id: 'owner' };
const position = { role: 'owner' as const, audience: 'members' as const, historyFromInputSeq: 0 };

describe('authorized artifact references in later Session turns', () => {
  it('retains an older artifact independently of tool traces and resolves exact owner metadata', async () => {
    const describeVersion = vi.fn(async (_scope, _actor, _session, resourceId, versionRef) => ({
      name: `${resourceId}.xlsx`,
      documentId: `document-${resourceId}`,
      documentVersion: Number(versionRef.slice(1)),
      digest: `actual-${versionRef}`,
      contentLength: 42
    }));
    const resources = {
      list: vi.fn(async () => [
        link('old-excel', 'v1'),
        link('old-excel', 'v2'),
        link('new-pptx', 'v1')
      ]),
      describe: describeVersion
    };
    const text = await readSessionArtifactContext({
      resources,
      scope,
      actor,
      sessionId: 'session',
      position,
      beforeInputSeq: 40
    });
    expect(JSON.parse(text!)).toEqual({
      artifactReferences: [
        {
          resourceId: 'old-excel',
          versionRef: 'v2',
          digest: 'actual-v2',
          name: 'old-excel.xlsx',
          documentId: 'document-old-excel',
          documentVersion: 2
        },
        {
          resourceId: 'new-pptx',
          versionRef: 'v1',
          digest: 'actual-v1',
          name: 'new-pptx.xlsx',
          documentId: 'document-new-pptx',
          documentVersion: 1
        }
      ],
      omittedReferenceCount: 0
    });
    expect(describeVersion.mock.calls).toEqual([
      [scope, actor, 'session', 'old-excel', 'v2'],
      [scope, actor, 'session', 'new-pptx', 'v1']
    ]);
  });
  it('does not resolve owner-only, unlinked, older restricted history or future input references', async () => {
    const describeVersion = vi.fn(async () => ({ digest: 'actual', contentLength: 42 }));
    const resources = {
      list: vi.fn(async () => [
        link('old', 'v1', 1),
        link('future', 'v1', 5),
        { ...link('owner-only', 'v1', 3), audience: 'owner' as const },
        { ...link('removed', 'v1', 3), unlinkedAt: '2026-10-03T00:00:03Z' }
      ]),
      describe: describeVersion
    };
    expect(
      await readSessionArtifactContext({
        resources,
        scope,
        actor,
        sessionId: 'session',
        position: { ...position, historyFromInputSeq: 2 },
        beforeInputSeq: 5
      })
    ).toBeNull();
    expect(describeVersion).not.toHaveBeenCalled();
  });
  it('omits inaccessible versions, preserves long references and refuses revoked session access', async () => {
    const resources = {
      list: vi.fn(async () => [link('inaccessible', 'v1'), link('large', 'v1')]),
      describe: vi.fn(async (_scope, _actor, _session, resourceId) =>
        resourceId === 'inaccessible'
          ? null
          : { digest: 'actual', contentLength: 42, name: 'actual-name'.repeat(100) }
      )
    };
    const text = await readSessionArtifactContext({
      resources,
      scope,
      actor,
      sessionId: 'session',
      position,
      beforeInputSeq: 5,
      maxCharacters: 100
    });
    expect(JSON.parse(text!)).toMatchObject({
      artifactReferences: [{ resourceId: 'large', name: 'actual-name'.repeat(100) }],
      omittedReferenceCount: 0
    });
    resources.list.mockImplementation(async () => {
      throw new Error('revoked');
    });
    await expect(
      readSessionArtifactContext({
        resources,
        scope,
        actor,
        sessionId: 'session',
        position,
        beforeInputSeq: 5
      })
    ).rejects.toThrow('revoked');
  });
});
