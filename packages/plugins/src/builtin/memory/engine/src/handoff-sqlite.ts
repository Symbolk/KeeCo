import { sha256Hex } from '@keeco/contracts/sha256';
import { z } from 'zod';
import type {
  SqliteDriverPort,
  SqliteDriverStatement as SqliteStatement
} from '@keeco/storage/driver';
import { scopedMemoryRecordSchema, type MemoryScopeRef } from '@keeco/contracts';
import { CoreMemoryError, type MemoryScopeAccess } from './core-memory-contract.js';

const recordSchema = scopedMemoryRecordSchema
  .extend({
    id: z.uuidv7().regex(/^[a-f0-9-]+$/),
    title: z.string().max(200),
    body: z.string().max(1000000).nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
  })
  .strict();
const schema = z.strictObject({
  version: z.literal(1),
  record: recordSchema,
  versions: z.array(
    z.strictObject({
      revision: z.number().int().positive(),
      data: recordSchema.extend({ erased: z.boolean().optional() }),
      commandId: z.string().min(1).max(256)
    })
  ),
  commands: z.array(
    z.strictObject({
      commandId: z.string().min(1).max(256),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
      revision: z.number().int().positive()
    })
  )
});
export function memoryHandoffSnapshot(id: string, serialized: string) {
  if (new TextEncoder().encode(serialized).byteLength > 32 * 1024 * 1024)
    throw new CoreMemoryError('memory_invalid');
  const body = schema.parse(JSON.parse(serialized));
  if (
    body.record.id !== id ||
    body.record.deleted ||
    body.versions.length !== body.record.revision ||
    body.commands.length !== body.versions.length ||
    new Set(body.commands.map((c) => c.commandId)).size !== body.commands.length ||
    body.versions.some(
      (v, i) =>
        v.revision !== i + 1 ||
        v.data.revision !== v.revision ||
        v.data.id !== id ||
        v.data.scope.kind !== body.record.scope.kind ||
        v.data.scope.id !== body.record.scope.id ||
        !body.commands.some((c) => c.commandId === v.commandId && c.revision === v.revision)
    ) ||
    JSON.stringify(body.versions.at(-1)?.data) !== JSON.stringify(body.record)
  )
    throw new CoreMemoryError('memory_invalid');
  return body;
}
/** This is the original memory owner's private preparation, never a second memory store. */
export class SqliteMemoryHandoff<Actor> {
  private access: ((actor: Actor, id: string, write: boolean) => Promise<void>) | undefined;
  constructor(
    private readonly db: Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>,
    private readonly authority: (actor: Actor, write: boolean) => Promise<MemoryScopeAccess[]>
  ) {}
  static async initialize(
    db: Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>
  ) {
    await db.migrate('memory-authority-staging', 1, [
      {
        sql: `CREATE TABLE memory_handoff_staging(
      transfer_id TEXT PRIMARY KEY,record_id TEXT NOT NULL,scope_kind TEXT NOT NULL,scope_id TEXT NOT NULL,
      digest TEXT NOT NULL,snapshot TEXT NOT NULL CHECK(json_valid(snapshot)))`
      }
    ]);
  }
  bindAccess(check: (actor: Actor, id: string, write: boolean) => Promise<void>) {
    if (this.access) throw new Error('memory_authority_already_bound');
    this.access = check;
  }
  async checkWrite(actor: Actor, id: string) {
    await this.access?.(actor, id, true);
  }
  private async allowed(actor: Actor, scope: MemoryScopeRef, write: boolean) {
    if (
      !(await this.authority(actor, write)).some(
        (s) => s.kind === scope.kind && s.id === scope.id && (!write || s.writable)
      )
    )
      throw new CoreMemoryError('memory_denied');
  }
  async read(actor: Actor, id: string) {
    const row = (await this.db.query('SELECT facts FROM memory_records WHERE id=?', [id])).rows[0];
    if (!row) throw new CoreMemoryError('memory_denied');
    const record = recordSchema.parse(JSON.parse(String(row.facts)));
    await this.allowed(actor, record.scope, false);
    await this.access?.(actor, id, false);
    return record;
  }
  async coordinate<T>(
    actor: Actor,
    id: string,
    targetScope: MemoryScopeRef,
    work: () => Promise<T>
  ): Promise<T> {
    const row = (
      await this.db.query('SELECT scope_kind,scope_id FROM memory_records WHERE id=?', [id])
    ).rows[0];
    const scope = row
      ? { kind: String(row.scope_kind) as MemoryScopeRef['kind'], id: String(row.scope_id) }
      : targetScope;
    await this.allowed(actor, scope, true);
    return this.db.coordinate(`core-memory:${scope.kind}:${scope.id}`, work);
  }
  async snapshot(actor: Actor, id: string) {
    const record = await this.read(actor, id);
    const versions = (
      await this.db.query(
        'SELECT revision,data,command_id FROM memory_versions WHERE record_id=? ORDER BY revision',
        [id]
      )
    ).rows;
    const commands = (
      await this.db.query(
        'SELECT command_id,digest,revision FROM memory_commands WHERE record_id=? ORDER BY revision',
        [id]
      )
    ).rows;
    const snapshot = JSON.stringify({
      version: 1,
      record,
      versions: versions.map((r) => ({
        revision: Number(r.revision),
        data: JSON.parse(String(r.data)),
        commandId: String(r.command_id)
      })),
      commands: commands.map((r) => ({
        revision: Number(r.revision),
        digest: String(r.digest),
        commandId: String(r.command_id)
      }))
    });
    memoryHandoffSnapshot(id, snapshot);
    return snapshot;
  }
  async assertVacant(actor: Actor, id: string, scope: MemoryScopeRef) {
    await this.allowed(actor, scope, true);
    if (
      (
        await this.db.query(
          'SELECT id FROM memory_records WHERE id=? OR (scope_kind=? AND scope_id=?)',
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
    const digest = sha256Hex(snapshot);
    await this.db.transaction([
      {
        sql: `INSERT INTO memory_handoff_staging VALUES(?,?,?,?,?,?)
      ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
      WHERE record_id=excluded.record_id AND scope_kind=excluded.scope_kind AND scope_id=excluded.scope_id
      AND digest=excluded.digest RETURNING transfer_id`,
        params: [transferId, id, scope.kind, scope.id, digest, snapshot],
        expectRows: 1
      }
    ]);
    return digest;
  }
  async activation(
    actor: Actor,
    id: string,
    transferId: string,
    digest: string
  ): Promise<SqliteStatement[]> {
    const row = (
      await this.db.query(
        'SELECT * FROM memory_handoff_staging WHERE transfer_id=? AND record_id=? AND digest=?',
        [transferId, id, digest]
      )
    ).rows[0];
    if (!row) throw new CoreMemoryError('memory_conflict');
    const scope = {
      kind: String(row.scope_kind) as MemoryScopeRef['kind'],
      id: String(row.scope_id)
    };
    await this.assertVacant(actor, id, scope);
    const body = memoryHandoffSnapshot(id, String(row.snapshot));
    const facts = { ...body.record, scope };
    return [
      {
        sql: 'INSERT INTO memory_records VALUES(?,?,?,?,?)',
        params: [id, scope.kind, scope.id, facts.revision, JSON.stringify(facts)]
      },
      ...body.versions.map((v) => ({
        sql: 'INSERT INTO memory_versions VALUES(?,?,?,?)',
        params: [id, v.revision, JSON.stringify({ ...v.data, scope }), v.commandId]
      })),
      ...body.commands.map((c) => ({
        sql: 'INSERT INTO memory_commands VALUES(?,?,?,?,?,?)',
        params: [scope.kind, scope.id, c.commandId, c.digest, id, c.revision]
      })),
      { sql: 'DELETE FROM memory_handoff_staging WHERE transfer_id=?', params: [transferId] }
    ];
  }
  async discard(actor: Actor, transferId: string) {
    const row = (
      await this.db.query(
        'SELECT scope_kind,scope_id FROM memory_handoff_staging WHERE transfer_id=?',
        [transferId]
      )
    ).rows[0];
    if (!row) return;
    await this.allowed(
      actor,
      { kind: String(row.scope_kind) as MemoryScopeRef['kind'], id: String(row.scope_id) },
      true
    );
    await this.db.query('DELETE FROM memory_handoff_staging WHERE transfer_id=?', [transferId]);
  }
}

export type MemoryAuthorityHandoffPort<Actor> = Pick<
  SqliteMemoryHandoff<Actor>,
  keyof SqliteMemoryHandoff<Actor>
>;
