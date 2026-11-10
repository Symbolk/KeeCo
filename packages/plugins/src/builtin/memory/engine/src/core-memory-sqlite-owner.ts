import { SqliteMemoryHandoff } from './handoff-sqlite.js';
import { sha256Hex } from '@keeco/contracts/sha256';
import { newEntityId } from '@keeco/ids';
import type { SqliteDriverPort } from '@keeco/storage/driver';
import {
  saveScopedMemorySchema,
  deleteScopedMemorySchema,
  type MemoryScopeRef,
  type ScopedMemoryRecord,
  type SaveScopedMemory,
  type DeleteScopedMemory,
  type SaveMemoryDocument,
  type MemoryDocumentHistory,
  type MemoryDocumentHistoryIndex
} from '@keeco/contracts';
import type { PortableCallGate } from './admission-portable.js';
import { CoreMemoryError, type MemoryScopeAccess } from './core-memory-contract.js';

/** SQLite owns the same singleton Markdown, complete versions and idempotent commands as the PG adapter. */
export class SqliteCoreMemoryOwner<Actor> {
  readonly authorityHandoff: SqliteMemoryHandoff<Actor>;
  protected constructor(
    private readonly db: Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>,
    private readonly authority: (actor: Actor, write: boolean) => Promise<MemoryScopeAccess[]>,
    private readonly gate: PortableCallGate
  ) {
    this.authorityHandoff = new SqliteMemoryHandoff(db, (actor, write) => {
      if (this.gate.closed) throw new Error('core_memory_closed');
      return authority(actor, write);
    });
  }
  static async open<Actor>(
    db: Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>,
    authority: (actor: Actor, write: boolean) => Promise<MemoryScopeAccess[]>,
    gate: PortableCallGate
  ) {
    await db.migrate('core-memory', 1, [
      {
        sql: 'CREATE TABLE memory_records(id TEXT PRIMARY KEY,scope_kind TEXT NOT NULL,scope_id TEXT NOT NULL,revision INTEGER NOT NULL,facts TEXT NOT NULL,UNIQUE(scope_kind,scope_id))'
      },
      {
        sql: 'CREATE TABLE memory_versions(record_id TEXT NOT NULL REFERENCES memory_records(id),revision INTEGER NOT NULL,data TEXT NOT NULL,command_id TEXT NOT NULL,PRIMARY KEY(record_id,revision))'
      },
      {
        sql: 'CREATE TABLE memory_commands(scope_kind TEXT NOT NULL,scope_id TEXT NOT NULL,command_id TEXT NOT NULL,digest TEXT NOT NULL,record_id TEXT NOT NULL REFERENCES memory_records(id),revision INTEGER NOT NULL,PRIMARY KEY(scope_kind,scope_id,command_id))'
      }
    ]);
    await SqliteMemoryHandoff.initialize(db);
    await db.migrate('core-memory-local-owner', 1, [
      { sql: 'SELECT owner_id FROM host_owners WHERE singleton=1', expectRows: 1 },
      {
        sql: `SELECT scope_id FROM memory_records WHERE scope_kind='personal'
          AND scope_id NOT IN (SELECT account_id FROM host_owner_legacy_accounts)
          AND scope_id NOT IN (SELECT owner_id FROM host_owners)`,
        expectRows: 0
      },
      {
        sql: `CREATE TABLE memory_owner_legacy_commands AS SELECT c.* FROM memory_commands c
          JOIN host_owner_legacy_accounts m ON m.account_id=c.scope_id WHERE c.scope_kind='personal'`
      },
      {
        sql: `UPDATE memory_records SET
          facts=json_set(facts,'$.scope.id',(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=scope_id)),
          scope_id=(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=scope_id)
          WHERE scope_kind='personal' AND scope_id IN (SELECT account_id FROM host_owner_legacy_accounts)`
      },
      {
        sql: `UPDATE memory_versions SET data=json_set(data,'$.scope.id',
          (SELECT scope_id FROM memory_records WHERE id=record_id)) WHERE record_id IN
          (SELECT id FROM memory_records WHERE scope_kind='personal')`
      },
      {
        sql: `UPDATE memory_commands SET scope_id=(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=scope_id)
          WHERE scope_kind='personal' AND scope_id IN (SELECT account_id FROM host_owner_legacy_accounts)`
      },
      // The signed transfer snapshot/digest remain immutable; only the local target scope changes.
      {
        sql: `UPDATE memory_handoff_staging SET scope_id=(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=scope_id)
          WHERE scope_kind='personal' AND scope_id IN (SELECT account_id FROM host_owner_legacy_accounts)`
      }
    ]);
    return new SqliteCoreMemoryOwner(db, authority, gate);
  }
  close() {
    this.gate.close();
  }
  drain() {
    return this.gate.drain();
  }
  get closed() {
    return this.gate.closed;
  }
  private use<T>(actor: Actor, write: boolean, work: (scopes: MemoryScopeAccess[]) => Promise<T>) {
    return this.gate.run(
      () => new Error('core_memory_closed'),
      async () => work(await this.authority(actor, write))
    );
  }
  private allowed(scopes: MemoryScopeAccess[], scope: MemoryScopeRef, write = false) {
    if (!scopes.some((s) => s.kind === scope.kind && s.id === scope.id && (!write || s.writable)))
      throw new CoreMemoryError('memory_denied');
  }
  async scopes(actor: Actor) {
    return this.use(actor, false, async (scopes) =>
      scopes.map(({ kind, id, label, writable }) => ({ kind, id, label, writable }))
    );
  }
  private async row(scope: MemoryScopeRef): Promise<ScopedMemoryRecord | null> {
    const row = (
      await this.db.query('SELECT facts FROM memory_records WHERE scope_kind=? AND scope_id=?', [
        scope.kind,
        scope.id
      ])
    ).rows[0];
    return row ? (JSON.parse(String(row.facts)) as ScopedMemoryRecord) : null;
  }
  currentMany(actor: Actor, requested: readonly MemoryScopeRef[]) {
    return this.use(actor, false, async (scopes) => {
      for (const scope of requested) this.allowed(scopes, scope);
      const rows = await Promise.all(requested.map((scope) => this.row(scope)));
      const fresh = await this.authority(actor, false);
      for (const scope of requested) this.allowed(fresh, scope);
      return rows;
    });
  }
  async current(actor: Actor, scope: MemoryScopeRef) {
    return (await this.currentMany(actor, [scope]))[0] ?? null;
  }
  async list(actor: Actor, scope: MemoryScopeRef, query = '') {
    const row = await this.current(actor, scope);
    return row &&
      !row.deleted &&
      `${row.title}\n${row.body ?? ''}`.toLowerCase().includes(query.toLowerCase())
      ? [row]
      : [];
  }
  async document(actor: Actor, scope: MemoryScopeRef) {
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
    return this.use(actor, false, async (scopes) => {
      this.allowed(scopes, scope);
      const rows = (
        await this.db.query(
          'SELECT v.revision,v.data,v.command_id FROM memory_versions v JOIN memory_records r ON r.id=v.record_id WHERE r.scope_kind=? AND r.scope_id=? ORDER BY v.revision DESC LIMIT 50',
          [scope.kind, scope.id]
        )
      ).rows;
      this.allowed(await this.authority(actor, false), scope);
      return rows.map((r) => {
        const data = JSON.parse(String(r.data)) as ScopedMemoryRecord & { erased?: boolean };
        return {
          revision: Number(r.revision),
          memory: { text: data.body ?? '' },
          enabled: data.enabled,
          updatedAt: data.updatedAt,
          commandId: String(r.command_id),
          erased: data.erased ?? data.deleted
        };
      });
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
    return this.use(actor, false, async (scopes) => {
      this.allowed(scopes, scope);
      const rows = (
        await this.db.query(
          `SELECT v.revision,v.command_id,json_extract(v.data,'$.enabled') AS enabled,
         json_extract(v.data,'$.updatedAt') AS updated_at,
         COALESCE(json_extract(v.data,'$.erased'),json_extract(v.data,'$.deleted'),0) AS erased
         FROM memory_versions v JOIN memory_records r ON r.id=v.record_id
         WHERE r.scope_kind=? AND r.scope_id=? AND (? IS NULL OR v.revision<?)
         ORDER BY v.revision DESC LIMIT ?`,
          [
            scope.kind,
            scope.id,
            options.beforeRevision ?? null,
            options.beforeRevision ?? null,
            limit + 1
          ]
        )
      ).rows;
      this.allowed(await this.authority(actor, false), scope);
      const items = rows.slice(0, limit).map((row) => ({
        revision: Number(row.revision),
        enabled: Boolean(row.enabled),
        updatedAt: String(row.updated_at),
        commandId: row.command_id === null ? null : String(row.command_id),
        erased: Boolean(row.erased)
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
    return this.use(actor, false, async (scopes) => {
      this.allowed(scopes, scope);
      const row = (
        await this.db.query(
          'SELECT v.revision,v.data,v.command_id FROM memory_versions v JOIN memory_records r ON r.id=v.record_id WHERE r.scope_kind=? AND r.scope_id=? AND v.revision=? LIMIT 1',
          [scope.kind, scope.id, revision]
        )
      ).rows[0];
      this.allowed(await this.authority(actor, false), scope);
      if (!row) return null;
      const data = JSON.parse(String(row.data)) as ScopedMemoryRecord & { erased?: boolean };
      return {
        revision: Number(row.revision),
        memory: { text: data.body ?? '' },
        enabled: data.enabled,
        updatedAt: data.updatedAt,
        commandId: row.command_id === null ? null : String(row.command_id),
        erased: data.erased ?? data.deleted
      };
    });
  }
  save(actor: Actor, input: SaveScopedMemory, _source?: { sessionId?: string }) {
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
    return this.write(actor, parsed.data, false);
  }
  forget(actor: Actor, input: DeleteScopedMemory, _source?: { sessionId?: string }) {
    const parsed = deleteScopedMemorySchema.safeParse(input);
    if (!parsed.success) throw new CoreMemoryError('memory_invalid');
    return this.write(actor, parsed.data, true);
  }
  private write(actor: Actor, input: SaveScopedMemory | DeleteScopedMemory, forgotten: boolean) {
    return this.use(actor, true, async (scopes) => {
      this.allowed(scopes, input.scope, true);
      const { commandId, ...semantic } = input;
      const digest = sha256Hex(JSON.stringify([forgotten, semantic]));
      return this.db.coordinate(`core-memory:${input.scope.kind}:${input.scope.id}`, async () => {
        this.allowed(await this.authority(actor, true), input.scope, true);
        const owned = await this.row(input.scope);
        if (owned) await this.authorityHandoff.checkWrite(actor, owned.id);
        const prior = (
          await this.db.query(
            'SELECT * FROM memory_commands WHERE scope_kind=? AND scope_id=? AND command_id=?',
            [input.scope.kind, input.scope.id, commandId]
          )
        ).rows[0];
        if (prior) {
          if (prior.digest !== digest) {
            const legacy = (
              await this.db.query(
                `SELECT c.scope_id,c.digest FROM memory_owner_legacy_commands c
               JOIN host_owner_legacy_accounts m ON m.account_id=c.scope_id
               WHERE m.owner_id=? AND c.command_id=? AND c.record_id=? AND c.revision=?`,
                [input.scope.id, commandId, String(prior.record_id), Number(prior.revision)]
              )
            ).rows;
            if (
              !legacy.some(
                (row) =>
                  row.digest ===
                  sha256Hex(
                    JSON.stringify([
                      forgotten,
                      { ...semantic, scope: { ...semantic.scope, id: String(row.scope_id) } }
                    ])
                  )
              )
            )
              throw new CoreMemoryError('memory_conflict');
          }
          return { id: String(prior.record_id), revision: Number(prior.revision), replayed: true };
        }
        const current = await this.row(input.scope);
        if (input.id !== undefined && input.id !== current?.id)
          throw new CoreMemoryError('memory_conflict');
        if (current?.deleted && input.id) throw new CoreMemoryError('memory_deleted');
        if (
          input.expectedRevision !== undefined &&
          input.expectedRevision !== (current?.revision ?? 0)
        )
          throw new CoreMemoryError('memory_conflict');
        const now = new Date().toISOString();
        const save = forgotten ? null : (input as SaveScopedMemory);
        const row: ScopedMemoryRecord = {
          id: current?.id ?? newEntityId(),
          scope: input.scope,
          title: save?.title ?? '',
          body: save?.body ?? null,
          revision: (current?.revision ?? 0) + 1,
          enabled: save?.enabled ?? false,
          private: save?.private ?? current?.private ?? false,
          deleted: forgotten,
          createdAt: current?.createdAt ?? now,
          updatedAt: now
        };
        this.allowed(await this.authority(actor, true), input.scope, true);
        await this.db.transaction([
          {
            sql: 'INSERT INTO memory_records VALUES(?,?,?,?,?) ON CONFLICT(scope_kind,scope_id) DO UPDATE SET revision=excluded.revision,facts=excluded.facts WHERE memory_records.revision=? RETURNING id',
            params: [
              row.id,
              row.scope.kind,
              row.scope.id,
              row.revision,
              JSON.stringify(row),
              current?.revision ?? 0
            ],
            expectRows: 1
          },
          ...(forgotten
            ? [
                {
                  sql: "UPDATE memory_versions SET data=json_set(data,'$.body',NULL,'$.title','','$.erased',json('true')) WHERE record_id=?",
                  params: [row.id]
                }
              ]
            : []),
          {
            sql: 'INSERT INTO memory_versions VALUES(?,?,?,?)',
            params: [row.id, row.revision, JSON.stringify(row), commandId]
          },
          {
            sql: 'INSERT INTO memory_commands VALUES(?,?,?,?,?,?)',
            params: [row.scope.kind, row.scope.id, commandId, digest, row.id, row.revision]
          }
        ]);
        return { id: row.id, revision: row.revision, replayed: false };
      });
    });
  }
}
