import type { Pool } from 'pg';
import { PgCollaborationStore } from '@keeco/collaboration';
import {
  CoreMemoryService,
  MemoryError,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore,
  loadBundledCoreMemoryGuide
} from '@keeco/memory';

/** Same stores and membership rules as the API memory plugin; borrows the worker pool. */
export function createWorkerMemory(pool: Pool): CoreMemoryService {
  const collaborations = new PgCollaborationStore(pool);
  return new CoreMemoryService({
    memory: new PgCoreMemoryCollaborationStore(pool),
    identities: new PgCoreMemoryIdentityStore(pool),
    agents: new PgCoreMemoryAgentStore(pool),
    guide: loadBundledCoreMemoryGuide(),
    collaborations: {
      async requireMembership(actor, id) {
        const record = await collaborations.getCollaboration(id);
        if (!record || record.tenantId !== actor.tenantId)
          throw new MemoryError('collaboration_not_found', 'No such collaboration.');
        const members = await collaborations.listParticipants(id);
        if (
          !members.some(
            (member) =>
              member.principalType === 'human' &&
              member.principalId === actor.userId &&
              member.status === 'active'
          )
        )
          throw new MemoryError('collaboration_membership_required', 'Active membership required.');
      },
      listCollaborators: (_actor, id) => collaborations.listParticipants(id)
    }
  });
}
