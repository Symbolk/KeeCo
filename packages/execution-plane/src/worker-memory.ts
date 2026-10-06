import type { Pool } from 'pg';
import {
  CoreMemoryService,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore,
  loadBundledCoreMemoryGuide
} from '@keeco/memory';
import { PgCollaborationLegacyReader } from './collaboration-legacy-reader.js';

/** The worker borrows the same Session membership/memory adapters as the API. */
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
