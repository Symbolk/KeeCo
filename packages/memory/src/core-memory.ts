import { CallGate } from './admission.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  saveScopedMemorySchema,
  deleteScopedMemorySchema,
  type SaveScopedMemory,
  type DeleteScopedMemory,
  type ScopedMemoryRecord,
  type MemoryScopeRef,
  type MemoryScopeView
} from '@keeco/contracts';

export class CoreMemoryError extends Error {
  constructor(
    readonly code: 'memory_denied' | 'memory_conflict' | 'memory_invalid' | 'memory_deleted'
  ) {
    super(code);
  }
}
export interface MemoryScopeAccess extends MemoryScopeView {
  accountId?: string;
  tenantId?: string;
}
/** Current identity/resource authority, supplied by the application boundary. */
export interface MemoryScopeAuthority<Actor> {
  scopes(db: PoolClient, actor: Actor, write: boolean): Promise<MemoryScopeAccess[]>;
}
interface Row extends QueryResultRow {
  id: string;
  scope_kind: MemoryScopeRef['kind'];
  scope_id: string;
  title: string;
  body: string | null;
  revision: number;
  enabled: boolean;
  private: boolean;
  deleted: boolean;
  created_at: Date;
  updated_at: Date;
}
const wire = (row: Row): ScopedMemoryRecord => ({
  id: row.id,
  scope: { kind: row.scope_kind, id: row.scope_id },
  title: row.title,
  body: row.body,
  revision: row.revision,
  enabled: row.enabled,
  private: row.private,
  deleted: row.deleted,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString()
});
const sameScope = (a: MemoryScopeRef, b: MemoryScopeRef) => a.kind === b.kind && a.id === b.id;

/** One record/version/command transaction, regardless of content or scope. */
export class CoreMemory<Actor> {
  private readonly gate = new CallGate();
  close() {
    this.gate.close();
  }
  drain() {
    return this.gate.drain();
  }
  get closed() {
    return this.gate.closed;
  }

  constructor(
    private readonly pool: Pool,
    private readonly authority: MemoryScopeAuthority<Actor>
  ) {}

  private async within<T>(
    actor: Actor,
    write: boolean,
    work: (db: PoolClient, scopes: MemoryScopeAccess[]) => Promise<T>
  ): Promise<T> {
    return this.gate.run(
      () => new Error('core_memory_closed'),
      async () => {
        const db = await this.pool.connect();
        try {
          await db.query('BEGIN');
          const scopes = await this.authority.scopes(db, actor, write);
          const result = await work(db, scopes);
          const current = await this.authority.scopes(db, actor, false);
          if (JSON.stringify(current) !== JSON.stringify(scopes))
            throw new CoreMemoryError('memory_denied');
          await db.query('COMMIT');
          return result;
        } catch (error) {
          await db.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          db.release();
        }
      }
    );
  }
  scopes(actor: Actor) {
    return this.within(actor, false, async (_db, scopes) =>
      scopes.map(({ kind, id, label, writable }) => ({
        kind,
        id,
        label,
        writable
      }))
    );
  }
  list(actor: Actor, scope: MemoryScopeRef, query = '') {
    return this.within(actor, false, async (db, scopes) => {
      if (!scopes.some((item) => sameScope(item, scope)))
        throw new CoreMemoryError('memory_denied');
      const rows = await db.query<Row>(
        `SELECT * FROM memory_records WHERE scope_kind=$1 AND scope_id=$2 AND NOT deleted
         AND ($3='' OR strpos(lower(title||E'\n'||coalesce(body,'')),lower($3))>0) ORDER BY updated_at DESC,id`,
        [scope.kind, scope.id, query]
      );
      return rows.rows.map(wire);
    });
  }
  async save(actor: Actor, input: SaveScopedMemory) {
    const parsed = saveScopedMemorySchema.safeParse(input);
    if (!parsed.success || (parsed.data.private && parsed.data.scope.kind !== 'personal'))
      throw new CoreMemoryError('memory_invalid');
    return this.write(actor, parsed.data, false);
  }
  async forget(actor: Actor, input: DeleteScopedMemory) {
    const parsed = deleteScopedMemorySchema.safeParse(input);
    if (!parsed.success) throw new CoreMemoryError('memory_invalid');
    return this.write(actor, parsed.data, true);
  }
  private write(actor: Actor, input: SaveScopedMemory | DeleteScopedMemory, forgotten: boolean) {
    return this.within(actor, true, async (db, scopes) => {
      const access = scopes.find((item) => sameScope(item, input.scope) && item.writable);
      if (!access) throw new CoreMemoryError('memory_denied');
      const { commandId, ...semantic } = input;
      const digest = createHash('sha256')
        .update(JSON.stringify([forgotten, semantic]))
        .digest('hex');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify(['memory', input.scope])
      ]);
      const prior = (
        await db.query<{ digest: string; record_id: string; revision: number }>(
          'SELECT * FROM memory_commands WHERE scope_kind=$1 AND scope_id=$2 AND command_id=$3',
          [input.scope.kind, input.scope.id, commandId]
        )
      ).rows[0];
      if (prior) {
        if (prior.digest !== digest) throw new CoreMemoryError('memory_conflict');
        return { id: prior.record_id, revision: prior.revision, replayed: true };
      }
      // Resolve the singleton only after the scope lock and command replay check.
      // Retrying a document create must not acquire a different semantic digest.
      const projectDocument =
        input.scope.kind === 'project'
          ? (
              await db.query<{ id: string }>(
                "SELECT id FROM memory_records WHERE scope_kind='project' AND scope_id=$1 AND NOT deleted FOR UPDATE",
                [input.scope.id]
              )
            ).rows[0]
          : undefined;
      if (projectDocument && input.id && input.id !== projectDocument.id)
        throw new CoreMemoryError('memory_conflict');
      const id = input.id ?? projectDocument?.id ?? newEntityId();
      const current = (
        await db.query<Row>('SELECT * FROM memory_records WHERE id=$1 FOR UPDATE', [id])
      ).rows[0];
      if (
        current &&
        (current.scope_kind !== input.scope.kind || current.scope_id !== input.scope.id)
      )
        throw new CoreMemoryError('memory_denied');
      if (current?.deleted) throw new CoreMemoryError('memory_deleted');
      if (
        (current?.revision ?? 0) !== input.expectedRevision ||
        (input.id !== undefined && !current)
      )
        throw new CoreMemoryError('memory_conflict');
      const save = forgotten ? null : (input as SaveScopedMemory);
      if (!current && forgotten) throw new CoreMemoryError('memory_conflict');
      const revision = (current?.revision ?? 0) + 1;
      const row = (
        await db.query<Row>(
          `INSERT INTO memory_records(id,scope_kind,scope_id,owner_account_id,tenant_id,title,body,revision,enabled,private,deleted)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,revision=excluded.revision,
           enabled=excluded.enabled,private=excluded.private,deleted=excluded.deleted,
           updated_at=now() RETURNING *`,
          [
            id,
            input.scope.kind,
            input.scope.id,
            access.accountId ?? null,
            access.tenantId ?? null,
            save?.title ?? '',
            save?.body ?? null,
            revision,
            save?.enabled ?? false,
            save?.private ?? current?.private ?? false,
            forgotten
          ]
        )
      ).rows[0]!;
      if (forgotten) await db.query('DELETE FROM memory_versions WHERE record_id=$1', [id]);
      await db.query('INSERT INTO memory_versions(record_id,revision,data) VALUES($1,$2,$3)', [
        id,
        revision,
        wire(row)
      ]);
      await db.query(
        'INSERT INTO memory_commands(scope_kind,scope_id,command_id,digest,record_id,revision) VALUES($1,$2,$3,$4,$5,$6)',
        [input.scope.kind, input.scope.id, commandId, digest, id, revision]
      );
      return { id, revision, replayed: false };
    });
  }
}
