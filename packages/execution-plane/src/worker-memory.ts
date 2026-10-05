import type { Pool } from 'pg';
import {
  CoreMemoryService,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore,
  loadBundledCoreMemoryGuide
} from '@keeco/memory';
import { PgCollaborationLegacyReader } from './collaboration-legacy-reader.js';

/**
 * Same stores and membership rules as the API memory plugin; borrows the
 * worker pool. US11 slice (c): collaboration access goes through the local
 * read-only legacy reader — historical workspaces keep their membership
 * checks; unified Sessions never create collaborations rows (retired
 * aggregate), so new handles fail closed instead of resurrecting one.
 */
export function createWorkerMemory(pool: Pool): CoreMemoryService {
  const collaborations = new PgCollaborationLegacyReader(pool);
  return new CoreMemoryService({
    memory: new PgCoreMemoryCollaborationStore(pool),
    identities: new PgCoreMemoryIdentityStore(pool),
    agents: new PgCoreMemoryAgentStore(pool),
    guide: loadBundledCoreMemoryGuide(),
    collaborations: collaborations.memoryAccess
  });
}
