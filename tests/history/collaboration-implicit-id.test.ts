import { describe, expect, it } from 'vitest';
import { InMemoryCollaborationStore } from '../helpers/retired-collaboration/index.js';
import { isEntityId, newEntityId } from '@keeco/ids';

describe('historical collaboration identity (not current Session authority)', () => {
  it('claims one UUID v7 collaboration for simultaneous retries', async () => {
    const store = new InMemoryCollaborationStore();
    const digest = 'same-initial-message';
    const legacyId = 'colb_legacy_digest';
    const makeInput = () => ({
      collaborationId: newEntityId(),
      tenantId: 'tenant-a',
      workspaceId: 'workspace-a',
      kind: 'group' as const,
      purpose: 'general' as const,
      title: 'Initial request',
      ownerId: 'owner-a',
      now: new Date('2026-09-23T00:00:00Z')
    });

    const [first, second] = await Promise.all([
      store.claimImplicitCollaboration(makeInput(), digest, legacyId),
      store.claimImplicitCollaboration(makeInput(), digest, legacyId)
    ]);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(isEntityId(first.record.id)).toBe(true);
    expect(second.record.id).toBe(first.record.id);
    expect((await store.listEvents(first.record.id, 0, 100)).events).toHaveLength(2);
  });
});
