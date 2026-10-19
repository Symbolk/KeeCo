import type { SqliteDatabase } from '@keeco/storage';
import { InteractionState } from './store-state.js';
import type { InteractionStore } from './store.js';

/**
 * SQLite is the exclusive owner of interaction state. Existing transition
 * rules run on a freshly loaded, disposable working copy. A single CAS commit
 * makes leases, fences, tombstones, operations and events atomic; there is no
 * provider I/O inside this transaction and no authoritative process cache.
 * The local SQLite host permits one OS-locked owner; adapters sharing that
 * owner serialize through its coordination port. The durable revision also
 * rejects stale writes. Driver processes themselves are never resurrected.
 */
export async function openSqliteInteractionStore(db: SqliteDatabase): Promise<InteractionStore> {
  await db.migrate('interaction', 1, [
    {
      sql: 'CREATE TABLE interaction_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,state TEXT NOT NULL CHECK(json_valid(state)))'
    }
  ]);
  const methods = new Set(
    Object.getOwnPropertyNames(InteractionState.prototype).filter(
      (k) =>
        ![
          'constructor',
          'importState',
          'exportState',
          'serialize',
          'currentActivationLocked',
          'preDispatchRecheckLocked',
          'operationByKeyLocked'
        ].includes(k)
    )
  );
  return new Proxy({} as InteractionStore, {
    get(_target, key) {
      if (typeof key !== 'string' || !methods.has(key)) return undefined;
      return (...args: unknown[]) =>
        db.coordinate('interaction-state', async () => {
          const row = (await db.query('SELECT revision,state FROM interaction_state WHERE id=1'))
            .rows[0];
          const state = new InteractionState();
          if (row) state.importState(String(row.state));
          const before = state.exportState();
          const method = Reflect.get(state, key) as (...args: unknown[]) => Promise<unknown>;
          const result = await method.apply(state, args);
          const after = state.exportState();
          if (after !== before)
            await db.transaction([
              row
                ? {
                    sql: 'UPDATE interaction_state SET revision=revision+1,state=? WHERE id=1 AND revision=? RETURNING revision',
                    params: [after, Number(row.revision)],
                    expectRows: 1
                  }
                : {
                    sql: 'INSERT INTO interaction_state VALUES(1,1,?) RETURNING revision',
                    params: [after],
                    expectRows: 1
                  }
            ]);
          return result;
        });
    }
  });
}
