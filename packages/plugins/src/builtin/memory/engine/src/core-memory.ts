import { pgTransaction } from '@keeco/storage';
import { PgMemoryHandoff } from './handoff-pg.js';
import type { MemoryAuthorityHandoffPort } from './handoff-sqlite.js';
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
  type MemoryDocumentView,
  type SaveMemoryDocument,
  type MemoryDocumentHistory,
  type MemoryDocumentHistoryIndex
} from '@keeco/contracts';

import { CoreMemoryError, type MemoryScopeAccess } from './core-memory-contract.js';
export { CoreMemoryError, type MemoryScopeAccess } from './core-memory-contract.js';
/** Current identity/resource authority, supplied by the application boundary. */
export interface MemoryScopeAuthority<Actor> {
  scopes(db: PoolClient, actor: Actor, write: boolean): Promise<MemoryScopeAccess[]>;
}
/** Public domain contract shared by storage adapters; private driver state is never part of a host port. */
export type CoreMemoryPort<Actor> = Pick<CoreMemory<Actor>, keyof CoreMemory<Actor>>;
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
export const memoryRecordView = (row: Row): ScopedMemoryRecord => ({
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

/** One current Markdown per scope; whole-document versions and command receipts commit together. */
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
  ) {
    this.authorityHandoff = new PgMemoryHandoff(pool, {
      scopes: (db, actor, write) => {
        if (this.gate.closed) throw new Error('core_memory_closed');
        return authority.scopes(db, actor, write);
      }
    });
  }
  readonly authorityHandoff: MemoryAuthorityHandoffPort<Actor>;

  private async within<T>(
    actor: Actor,
    write: boolean,
    work: (db: PoolClient, scopes: MemoryScopeAccess[]) => Promise<T>
  ): Promise<T> {
    return this.gate.run(
      () => new Error('core_memory_closed'),
      async () => {
        return pgTransaction(this.pool, async (db) => {
          const scopes = await this.authority.scopes(db, actor, write);
          const result = await work(db, scopes);
          const current = await this.authority.scopes(db, actor, false);
          if (JSON.stringify(current) !== JSON.stringify(scopes))
            throw new CoreMemoryError('memory_denied');
          return result;
        });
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
         AND ($3='' OR strpos(lower(title||E'\n'||coalesce(body,'')),lower($3))>0) ORDER BY created_at,id`,
        [scope.kind, scope.id, query]
      );
      return rows.rows.map(memoryRecordView);
    });
  }
  async current(actor: Actor, scope: MemoryScopeRef): Promise<ScopedMemoryRecord | null> {
    return (await this.currentMany(actor, [scope]))[0] ?? null;
  }

  /** Read one authorized snapshot for all requested scopes, including empty/tombstoned scopes. */
  currentMany(
    actor: Actor,
    requested: readonly MemoryScopeRef[]
  ): Promise<(ScopedMemoryRecord | null)[]> {
    return this.within(actor, false, async (db, scopes) => {
      if (requested.some((scope) => !scopes.some((item) => sameScope(item, scope))))
        throw new CoreMemoryError('memory_denied');
      if (!requested.length) return [];
      const rows = await db.query<Row>(
        `SELECT * FROM memory_records r WHERE EXISTS (
           SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS s(kind text,id text)
           WHERE r.scope_kind=s.kind AND r.scope_id=s.id
         ) ORDER BY deleted,
           CASE WHEN deleted THEN updated_at END DESC,
           CASE WHEN NOT deleted THEN created_at END,id`,
        [JSON.stringify(requested.map(({ kind, id }) => ({ kind, id })))]
      );
      return requested.map((scope) => {
        const matching = rows.rows.filter(
          (row) => row.scope_kind === scope.kind && row.scope_id === scope.id
        );
        const records = matching.filter((row) => !row.deleted).map(memoryRecordView);
        if (!records.length) return matching[0] ? memoryRecordView(matching[0]) : null;
        return {
          ...records[0]!,
          updatedAt: records
            .map((record) => record.updatedAt)
            .sort()
            .at(-1)!,
          body:
            records.length > 1
              ? records.map((record) => `# ${record.title}\n\n${record.body ?? ''}`).join('\n\n')
              : records[0]!.body,
          revision: records.reduce((sum, record) => sum + record.revision, 0),
          enabled: records.every((record) => record.enabled),
          private: records.some((record) => record.private)
        };
      });
    });
  }
  async document(actor: Actor, scope: MemoryScopeRef): Promise<MemoryDocumentView> {
    const current = await this.current(actor, scope);
    return {
      memory: { text: current?.body ?? '' },
      revision: current?.revision ?? 0,
      enabled: current?.deleted ? true : (current?.enabled ?? true),
      private: current?.private ?? false,
      updatedAt: current?.updatedAt ?? null
    };
  }
  saveDocument(actor: Actor, input: SaveMemoryDocument, source?: { sessionId?: string }) {
    return this.save(
      actor,
      {
        commandId: input.commandId,
        expectedRevision: input.expectedRevision,
        scope: input.scope,
        body: input.memory.text,
        title: '',
        enabled: input.enabled,
        private: input.private ?? false
      },
      source
    );
  }
  history(actor: Actor, scope: MemoryScopeRef) {
    return this.within(actor, false, async (db, scopes) => {
      if (!scopes.some((item) => sameScope(item, scope)))
        throw new CoreMemoryError('memory_denied');
      const result = await db.query<{
        revision: number;
        data: ScopedMemoryRecord & { erased?: boolean };
        command_id: string | null;
      }>(
        `SELECT v.revision,v.data,c.command_id FROM memory_versions v
         JOIN memory_records r ON r.id=v.record_id
         LEFT JOIN memory_commands c ON c.record_id=v.record_id AND c.revision=v.revision
         WHERE r.id=(SELECT id FROM memory_records WHERE scope_kind=$1 AND scope_id=$2
           ORDER BY deleted,updated_at DESC,id LIMIT 1)
         ORDER BY v.revision DESC LIMIT 50`,
        [scope.kind, scope.id]
      );
      return result.rows.map((row) => ({
        revision: row.revision,
        memory: { text: row.data.body ?? '' },
        enabled: row.data.enabled,
        updatedAt: row.data.updatedAt,
        commandId: row.command_id,
        erased: row.data.erased ?? row.data.deleted
      }));
    });
  }
  historyIndex(
    actor: Actor,
    scope: MemoryScopeRef,
    options: { beforeRevision?: number; limit?: number } = {}
  ): Promise<MemoryDocumentHistoryIndex> {
    const limit = options.limit ?? 20;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      (options.beforeRevision !== undefined &&
        (!Number.isSafeInteger(options.beforeRevision) || options.beforeRevision < 1))
    )
      throw new CoreMemoryError('memory_invalid');
    return this.within(actor, false, async (db, scopes) => {
      if (!scopes.some((item) => sameScope(item, scope)))
        throw new CoreMemoryError('memory_denied');
      const rows = (
        await db.query<{
          revision: number;
          command_id: string | null;
          enabled: boolean;
          updated_at: string;
          erased: boolean;
        }>(
          `SELECT v.revision,c.command_id,(v.data->>'enabled')::boolean AS enabled,
         v.data->>'updatedAt' AS updated_at,
         COALESCE((v.data->>'erased')::boolean,(v.data->>'deleted')::boolean,false) AS erased
         FROM memory_versions v JOIN memory_records r ON r.id=v.record_id
         LEFT JOIN memory_commands c ON c.record_id=v.record_id AND c.revision=v.revision
         WHERE r.id=(SELECT id FROM memory_records WHERE scope_kind=$1 AND scope_id=$2
           ORDER BY deleted,updated_at DESC,id LIMIT 1)
         AND ($3::bigint IS NULL OR v.revision<$3::bigint)
         ORDER BY v.revision DESC LIMIT $4`,
          [scope.kind, scope.id, options.beforeRevision ?? null, limit + 1]
        )
      ).rows;
      const items = rows.slice(0, limit).map((row) => ({
        revision: row.revision,
        commandId: row.command_id,
        enabled: row.enabled,
        updatedAt: row.updated_at,
        erased: row.erased
      }));
      return { items, nextBeforeRevision: rows.length > limit ? items.at(-1)!.revision : null };
    });
  }
  historyVersion(
    actor: Actor,
    scope: MemoryScopeRef,
    revision: number
  ): Promise<MemoryDocumentHistory | null> {
    if (!Number.isSafeInteger(revision) || revision < 1)
      throw new CoreMemoryError('memory_invalid');
    return this.within(actor, false, async (db, scopes) => {
      if (!scopes.some((item) => sameScope(item, scope)))
        throw new CoreMemoryError('memory_denied');
      const row = (
        await db.query<{
          revision: number;
          data: ScopedMemoryRecord & { erased?: boolean };
          command_id: string | null;
        }>(
          `SELECT v.revision,v.data,c.command_id FROM memory_versions v
         JOIN memory_records r ON r.id=v.record_id
         LEFT JOIN memory_commands c ON c.record_id=v.record_id AND c.revision=v.revision
         WHERE r.id=(SELECT id FROM memory_records WHERE scope_kind=$1 AND scope_id=$2
           ORDER BY deleted,updated_at DESC,id LIMIT 1) AND v.revision=$3::bigint LIMIT 1`,
          [scope.kind, scope.id, revision]
        )
      ).rows[0];
      if (!row) return null;
      return {
        revision: row.revision,
        memory: { text: row.data.body ?? '' },
        enabled: row.data.enabled,
        updatedAt: row.data.updatedAt,
        commandId: row.command_id,
        erased: row.data.erased ?? row.data.deleted
      };
    });
  }
  async save(actor: Actor, input: SaveScopedMemory, source?: { sessionId?: string }) {
    const labels = {
      global: '全局记忆',
      personal: '个人记忆',
      team: '团队记忆',
      project: '项目记忆',
      agent: '智能体记忆'
    };
    const parsed = saveScopedMemorySchema.safeParse({ ...input, title: labels[input.scope.kind] });
    if (!parsed.success || (parsed.data.private && parsed.data.scope.kind !== 'personal'))
      throw new CoreMemoryError('memory_invalid');
    return this.write(actor, parsed.data, false, source);
  }
  async forget(actor: Actor, input: DeleteScopedMemory, source?: { sessionId?: string }) {
    const parsed = deleteScopedMemorySchema.safeParse(input);
    if (!parsed.success) throw new CoreMemoryError('memory_invalid');
    return this.write(actor, parsed.data, true, source);
  }
  private write(
    actor: Actor,
    input: SaveScopedMemory | DeleteScopedMemory,
    forgotten: boolean,
    source?: { sessionId?: string }
  ) {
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
      const owned = await db.query<{ id: string }>(
        'SELECT id FROM memory_records WHERE scope_kind=$1 AND scope_id=$2',
        [input.scope.kind, input.scope.id]
      );
      for (const row of owned.rows) await this.authorityHandoff.checkWrite(actor, row.id);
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
      const documents = (
        await db.query<Row>(
          'SELECT * FROM memory_records WHERE scope_kind=$1 AND scope_id=$2 AND NOT deleted ORDER BY created_at,id FOR UPDATE',
          [input.scope.kind, input.scope.id]
        )
      ).rows;
      const previousDocument =
        documents[0] ??
        (
          await db.query<Row>(
            `SELECT * FROM memory_records WHERE scope_kind=$1 AND scope_id=$2
         ORDER BY updated_at DESC,id LIMIT 1 FOR UPDATE`,
            [input.scope.kind, input.scope.id]
          )
        ).rows[0];
      const id = input.id ?? previousDocument?.id ?? newEntityId();
      const current = (
        await db.query<Row>('SELECT * FROM memory_records WHERE id=$1 FOR UPDATE', [id])
      ).rows[0];
      if (
        current &&
        (current.scope_kind !== input.scope.kind || current.scope_id !== input.scope.id)
      )
        throw new CoreMemoryError('memory_denied');
      if (current?.deleted && input.id) throw new CoreMemoryError('memory_deleted');
      if (
        (input.expectedRevision !== undefined &&
          (current?.revision ?? 0) !== input.expectedRevision) ||
        (input.id !== undefined && !current)
      )
        throw new CoreMemoryError('memory_conflict');
      if (documents.length > 1 && current && !forgotten) {
        const combined = {
          ...memoryRecordView(current),
          body: documents.map((row) => `# ${row.title}\n\n${row.body ?? ''}`).join('\n\n'),
          revision: documents.reduce((sum, row) => sum + row.revision, 0),
          enabled: documents.every((row) => row.enabled),
          private: documents.some((row) => row.private)
        };
        await db.query(
          `INSERT INTO memory_versions(record_id,revision,data) VALUES($1,$2,$3)
          ON CONFLICT(record_id,revision) DO NOTHING`,
          [id, combined.revision, combined]
        );
      }
      const save = forgotten ? null : (input as SaveScopedMemory);
      const revision =
        Math.max(
          current?.revision ?? 0,
          documents.reduce((sum, row) => sum + row.revision, 0)
        ) + 1;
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
      // A scope has one Markdown document. Retire legacy split rows only after the
      // caller has explicitly saved the complete text; keep their audit snapshots.
      for (const previous of documents.filter((item) => item.id !== id)) {
        await db.query(
          'UPDATE memory_records SET deleted=true,body=NULL,enabled=false,updated_at=now() WHERE id=$1',
          [previous.id]
        );
      }
      if (forgotten)
        await db.query(
          `UPDATE memory_versions SET data=jsonb_set(jsonb_set(jsonb_set(data,'{body}','null'::jsonb),'{title}','""'::jsonb),'{erased}','true'::jsonb) WHERE record_id IN
        (SELECT id FROM memory_records WHERE scope_kind=$1 AND scope_id=$2)`,
          [input.scope.kind, input.scope.id]
        );
      await db.query("SELECT set_config('keeco.memory_source_session',$1,true)", [
        source?.sessionId ?? ''
      ]);
      // Whole-document version snapshot. Conversation reads only the current Markdown.
      await db.query('INSERT INTO memory_versions(record_id,revision,data) VALUES($1,$2,$3)', [
        id,
        revision,
        memoryRecordView(row)
      ]);
      await db.query(
        'INSERT INTO memory_commands(scope_kind,scope_id,command_id,digest,record_id,revision) VALUES($1,$2,$3,$4,$5,$6)',
        [input.scope.kind, input.scope.id, commandId, digest, id, revision]
      );
      return { id, revision, replayed: false };
    });
  }
}
