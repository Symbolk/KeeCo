import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { pgExecutor, pgTransaction, type SqliteStatement } from '@keeco/storage';
import type { MemoryScopeRef } from '@keeco/contracts';
import { CoreMemoryError, memoryRecordView, type MemoryScopeAuthority } from './core-memory.js';
import { memoryHandoffSnapshot } from './handoff-sqlite.js';

/** The existing memory owner and scope authority, with PostgreSQL staging. */
export class PgMemoryHandoff<Actor> {
  private access: ((actor: Actor, id: string, write: boolean) => Promise<void>) | undefined;
  constructor(
    private readonly pool: Pool,
    private readonly authority: MemoryScopeAuthority<Actor>
  ) {}
  bindAccess(check: (actor: Actor, id: string, write: boolean) => Promise<void>) {
    if (this.access) throw new Error('memory_authority_already_bound');
    this.access = check;
  }
  async checkWrite(actor: Actor, id: string) {
    await this.access?.(actor, id, true);
  }
  private async allowed(actor: Actor, scope: MemoryScopeRef, write: boolean) {
    return pgTransaction(this.pool, async (db) => {
      const found = (await this.authority.scopes(db, actor, write)).find(
        (s) => s.kind === scope.kind && s.id === scope.id && (!write || s.writable)
      );
      if (!found) throw new CoreMemoryError('memory_denied');
      return found;
    });
  }
  async read(actor: Actor, id: string) {
    const row = (
      await pgExecutor(this.pool).query('SELECT * FROM memory_records WHERE id=$1', [id])
    ).rows[0];
    if (!row) throw new CoreMemoryError('memory_denied');
    const record = memoryRecordView(row as Parameters<typeof memoryRecordView>[0]);
    await this.allowed(actor, record.scope, false);
    await this.access?.(actor, id, false);
    return record;
  }
  coordinate<T>(
    actor: Actor,
    id: string,
    targetScope: MemoryScopeRef,
    work: () => Promise<T>
  ): Promise<T> {
    return pgTransaction(this.pool, async (db) => {
      const row = (
        await db.query('SELECT scope_kind,scope_id FROM memory_records WHERE id=$1', [id])
      ).rows[0];
      const scope = row
        ? { kind: row.scope_kind as MemoryScopeRef['kind'], id: String(row.scope_id) }
        : targetScope;
      await this.allowed(actor, scope, true);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify(['memory', scope])
      ]);
      const result = await work();
      await this.allowed(actor, scope, true);
      return result;
    });
  }
  async snapshot(actor: Actor, id: string) {
    const record = await this.read(actor, id);
    const q = pgExecutor(this.pool);
    const size = (
      await q.query(
        'SELECT coalesce(sum(octet_length(data::text)),0) AS size FROM memory_versions WHERE record_id=$1',
        [id]
      )
    ).rows[0];
    if (Number(size.size) > 31 * 1024 * 1024) throw new CoreMemoryError('memory_invalid');
    const versions = (
      await q.query(
        `SELECT v.revision,v.data,c.command_id FROM memory_versions v
      LEFT JOIN memory_commands c ON c.record_id=v.record_id AND c.revision=v.revision WHERE v.record_id=$1 ORDER BY v.revision`,
        [id]
      )
    ).rows;
    const commands = (
      await q.query(
        'SELECT command_id,digest,revision FROM memory_commands WHERE record_id=$1 ORDER BY revision',
        [id]
      )
    ).rows;
    const snapshot = JSON.stringify({
      version: 1,
      record,
      versions: versions.map((r) => ({
        revision: r.revision,
        data: r.data,
        commandId: r.command_id
      })),
      commands: commands.map((r) => ({
        revision: r.revision,
        digest: r.digest,
        commandId: r.command_id
      }))
    });
    memoryHandoffSnapshot(id, snapshot);
    return snapshot;
  }
  async assertVacant(actor: Actor, id: string, scope: MemoryScopeRef) {
    await this.allowed(actor, scope, true);
    if (
      (
        await pgExecutor(this.pool).query(
          'SELECT id FROM memory_records WHERE id=$1 OR (scope_kind=$2 AND scope_id=$3)',
          [id, scope.kind, scope.id]
        )
      ).rows.length
    )
      throw new CoreMemoryError('memory_conflict');
  }
  async stage(
    actor: Actor,
    id: string,
    transferId: string,
    snapshot: string,
    scope: MemoryScopeRef
  ) {
    const body = memoryHandoffSnapshot(id, snapshot);
    await this.allowed(actor, scope, true);
    if (body.record.private && scope.kind !== 'personal')
      throw new CoreMemoryError('memory_denied');
    const digest = createHash('sha256').update(snapshot).digest('hex');
    const result = await pgExecutor(this.pool).query(
      `INSERT INTO memory_handoff_staging(transfer_id,record_id,scope_kind,scope_id,digest,snapshot)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
      WHERE memory_handoff_staging.record_id=excluded.record_id AND memory_handoff_staging.scope_kind=excluded.scope_kind
      AND memory_handoff_staging.scope_id=excluded.scope_id AND memory_handoff_staging.digest=excluded.digest RETURNING transfer_id`,
      [transferId, id, scope.kind, scope.id, digest, snapshot]
    );
    if (result.rowCount !== 1) throw new CoreMemoryError('memory_conflict');
    return digest;
  }
  async activation(
    actor: Actor,
    id: string,
    transferId: string,
    digest: string
  ): Promise<SqliteStatement[]> {
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT * FROM memory_handoff_staging WHERE transfer_id=$1 AND record_id=$2 AND digest=$3',
        [transferId, id, digest]
      )
    ).rows[0];
    if (!row || createHash('sha256').update(row.snapshot).digest('hex') !== digest)
      throw new CoreMemoryError('memory_conflict');
    const scope = { kind: row.scope_kind as MemoryScopeRef['kind'], id: String(row.scope_id) };
    await this.assertVacant(actor, id, scope);
    const access = await this.allowed(actor, scope, true);
    const body = memoryHandoffSnapshot(id, row.snapshot);
    const r = body.record;
    return [
      {
        sql: `INSERT INTO memory_records(id,scope_kind,scope_id,owner_account_id,tenant_id,title,body,revision,enabled,private,deleted,created_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        params: [
          id,
          scope.kind,
          scope.id,
          access.accountId ?? null,
          access.tenantId ?? null,
          r.title,
          r.body,
          r.revision,
          String(r.enabled),
          String(r.private),
          String(r.deleted),
          r.createdAt,
          r.updatedAt
        ],
        expectRows: 1
      },
      ...body.versions.map((v) => ({
        sql: 'INSERT INTO memory_versions(record_id,revision,data) VALUES($1,$2,$3)',
        params: [id, v.revision, JSON.stringify({ ...v.data, scope })],
        expectRows: 1
      })),
      ...body.commands.map((c) => ({
        sql: 'INSERT INTO memory_commands(scope_kind,scope_id,command_id,digest,record_id,revision) VALUES($1,$2,$3,$4,$5,$6)',
        params: [scope.kind, scope.id, c.commandId, c.digest, id, c.revision],
        expectRows: 1
      })),
      {
        sql: 'DELETE FROM memory_handoff_staging WHERE transfer_id=$1',
        params: [transferId],
        expectRows: 1
      }
    ];
  }
  async discard(actor: Actor, transferId: string) {
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT scope_kind,scope_id FROM memory_handoff_staging WHERE transfer_id=$1',
        [transferId]
      )
    ).rows[0];
    if (!row) return;
    await this.allowed(
      actor,
      { kind: row.scope_kind as MemoryScopeRef['kind'], id: String(row.scope_id) },
      true
    );
    await pgExecutor(this.pool).query('DELETE FROM memory_handoff_staging WHERE transfer_id=$1', [
      transferId
    ]);
  }
}
