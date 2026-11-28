import type { SqliteDriverPort } from '@keeco/storage/driver';
type SqliteDatabase = Pick<SqliteDriverPort, 'query' | 'transaction' | 'migrate' | 'coordinate'>;
import { InteractionState } from './store-state.js';
import type { InteractionStore } from './store.js';

// Explicitly read-only operations. New mutations always take the disposable
// working-copy/CAS path unless independently reviewed as a read.
const READ_METHODS = new Set<keyof InteractionStore>([
  'getResource',
  'listResourcesByOwner',
  'listResourcesByStatuses',
  'listResourcesByAttachEndpoint',
  'countResourcesByNode',
  'resourceStatusCountsByTenant',
  'listResourcesByTenant',
  'listResourceEvents',
  'currentActivation',
  'getLease',
  'listActiveLeases',
  'listResourceLeases',
  'getOperation',
  'getOperationByKey',
  'listOperations',
  'operationStateCountsByTenant',
  'listTombstones',
  'listAnnotations',
  'deliveriesForCall',
  'listDeliveries',
  'listSessionResources',
  'listResourceSessions'
]);

async function migrateOwnerState(db: SqliteDatabase): Promise<void> {
  await db.migrate('interaction-local-owner', 1, [
    { sql: 'CREATE TABLE interaction_owner_legacy_state AS SELECT * FROM interaction_state' },
    {
      sql: 'CREATE TABLE interaction_owner_migration(id INTEGER PRIMARY KEY CHECK(id=1),owner_id TEXT NOT NULL REFERENCES host_owners(owner_id))'
    }
  ]);
  await db.coordinate('interaction-state', async () => {
    const owner = (await db.query('SELECT owner_id FROM host_owners WHERE singleton=1')).rows[0];
    if (!owner) throw new Error('interaction_local_owner_required');
    const done = (await db.query('SELECT owner_id FROM interaction_owner_migration WHERE id=1'))
      .rows[0];
    if (done) {
      if (done.owner_id !== owner.owner_id) throw new Error('interaction_owner_changed');
      return;
    }
    const aliases = new Map(
      (await db.query('SELECT account_id,owner_id FROM host_owner_legacy_accounts')).rows.map(
        (row) => [String(row.account_id), String(row.owner_id)]
      )
    );
    const row = (await db.query('SELECT revision,state FROM interaction_state WHERE id=1')).rows[0];
    let migrated: string | undefined;
    if (row) {
      const state = JSON.parse(String(row.state)) as Record<string, unknown>;
      if (state.schemaVersion !== undefined) throw new Error('interaction_legacy_version_invalid');
      const convert = (record: Record<string, unknown>, from: string, to: string) => {
        const value = record[from];
        if (typeof value !== 'string' || to in record || aliases.get(value) !== owner.owner_id)
          throw new Error('interaction_owner_unmapped');
        record[to] = owner.owner_id;
        delete record[from];
      };
      for (const name of ['resources', 'annotations', 'deliveries', 'sessionLinks', 'leases']) {
        const rows = state[name];
        if (!Array.isArray(rows)) throw new Error('interaction_legacy_state_invalid');
        for (const pair of rows) {
          if (!Array.isArray(pair) || pair.length !== 2 || !pair[1] || typeof pair[1] !== 'object')
            throw new Error('interaction_legacy_state_invalid');
          const record = pair[1] as Record<string, unknown>;
          if (name !== 'leases') convert(record, 'ownerAccountId', 'ownerSubjectId');
          else {
            const holder = record.holder as Record<string, unknown> | undefined;
            if (holder?.kind === 'controller') convert(holder, 'accountId', 'subjectId');
          }
        }
      }
      // Events and operation receipts remain original historical evidence.
      state.schemaVersion = 2;
      migrated = JSON.stringify(state);
    }
    await db.transaction([
      ...(row && migrated
        ? [
            {
              sql: 'UPDATE interaction_state SET state=?,revision=revision+1 WHERE id=1 AND revision=? RETURNING id',
              params: [migrated, Number(row.revision)],
              expectRows: 1
            }
          ]
        : []),
      {
        sql: 'INSERT INTO interaction_owner_migration VALUES(1,?)',
        params: [String(owner.owner_id)]
      }
    ]);
  });
}

/**
 * SQLite is the exclusive owner of interaction state. Existing transition
 * rules run on a freshly loaded, disposable working copy. A single CAS commit
 * makes leases, fences, tombstones, operations and events atomic; there is no
 * provider I/O inside this transaction. Read projections are reused only after
 * checking SQLite's durable revision, and never used as mutable working copies.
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
  await migrateOwnerState(db);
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
  let projection: { revision: number | null; state: InteractionState } | undefined;
  return new Proxy({} as InteractionStore, {
    get(_target, key) {
      if (typeof key !== 'string' || !methods.has(key)) return undefined;
      return (...args: unknown[]) =>
        db.coordinate('interaction-state', async () => {
          if (READ_METHODS.has(key as keyof InteractionStore)) {
            const head = (await db.query('SELECT revision FROM interaction_state WHERE id=1'))
              .rows[0];
            const revision = head ? Number(head.revision) : null;
            if (!projection || projection.revision !== revision) {
              const row = (
                await db.query('SELECT revision,state FROM interaction_state WHERE id=1')
              ).rows[0];
              const state = new InteractionState();
              if (row) state.importState(String(row.state));
              projection = { revision: row ? Number(row.revision) : null, state };
            }
            const method = Reflect.get(projection.state, key) as (
              ...args: unknown[]
            ) => Promise<unknown>;
            // Callers may mutate returned records; they must not mutate a
            // projection used by subsequent authorization checks.
            return structuredClone(await method.apply(projection.state, args));
          }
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
