import { enableMemoryHighlightRetention } from '@keeco/highlights';
import type { FastifyInstance } from 'fastify';
import type { Context } from '@keeco/cordis';
import type { SqliteDatabase } from '@keeco/storage';
import { applyCoreMemorySchema } from '@keeco/local-schema';
import { CallGate, localCoreMemory } from '@keeco/plugins/memory';
import { sqliteEngine } from '@keeco/storage/driver';
import { openLocalMemoryOwner } from '@keeco/execution-plane/memory-portable';
import { registerCoreMemoryRoutes } from './core-memory.js';

/** Node composition retains its ALS admission adapter and existing HTTP surface. */
export async function openLocalMemory(
  options: Omit<Parameters<typeof openLocalMemoryOwner>[0], 'openStore'> & {
    app: FastifyInstance;
    context: Context;
    db: SqliteDatabase;
  }
) {
  const owner = await openLocalMemoryOwner({
    ...options,
    openStore: async (authority) => {
      await applyCoreMemorySchema(options.db);
      const store = localCoreMemory(sqliteEngine(options.db), authority, new CallGate());
      await enableMemoryHighlightRetention(options.db);
      return store;
    }
  });
  await registerCoreMemoryRoutes(
    options.app,
    () => owner.core,
    options.context,
    (request) => {
      const actor = request.localActor;
      return actor ? { user: { id: actor.userId, tenantId: actor.tenantId } } : null;
    }
  );
  options.app.addHook('onClose', () => owner.dispose());
  return owner;
}
