import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { sessionContentSnapshotSchema, sessionImportOriginSchema } from '@keeco/contracts';
import { requireDefaultSessionsHash } from './platform-hash.js';
import { utf8Codec } from './codec.js';
import type { SqliteSessionStore, SessionSqliteDatabase, SessionSqlStatement } from './sqlite.js';

export type SessionHandoffActor = { tenantId: string; userId: string };
const snapshotSchema = z.strictObject({
  version: z.literal(1),
  sourceDeviceId: z.uuidv7().regex(/^[a-f0-9-]+$/),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  lifecycle: z.enum(['open', 'archived']),
  history: sessionContentSnapshotSchema
});
export function sessionHandoffSnapshot(id: string, snapshot: string) {
  if (utf8Codec().encode(snapshot).length > 32 * 1024 * 1024)
    throw new Error('session_handoff_too_large');
  const data = snapshotSchema.parse(JSON.parse(snapshot));
  if (data.history.resourceId !== id) throw new Error('session_handoff_identity_conflict');
  return data;
}
export interface SessionHandoffDependencies {
      workspaceId: string;
      nodeId(): string | null;
      capture(
        actor: SessionHandoffActor,
        id: string
      ): Promise<z.infer<typeof sessionContentSnapshotSchema>>;
      assertRunsStopped(actor: SessionHandoffActor, id: string): Promise<void>;
      assertMaterials(
        actor: SessionHandoffActor,
        refs: z.infer<typeof sessionContentSnapshotSchema>['contentRefs']
      ): Promise<void>;
    }
/** Session resource publication; historical text never becomes live admission, membership, or Run data. */
export class SqliteSessionHandoff {
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly sessions: SqliteSessionStore,
    private readonly deps: SessionHandoffDependencies
  ) {}
  /** Fences every original admission/journal mutation, including other store adapters sharing this DB. */
  async initialize() {
    const tables = [
      'sessions',
      'session_aliases',
      'session_memberships',
      'session_drafts',
      'session_submissions',
      'session_controls',
      'session_inputs',
      'session_events',
      'session_items',
      'session_projection_offsets',
      'session_goals',
      'session_questions',
      'session_delegations',
      'session_delegation_resources'
    ];
    const statements: SessionSqlStatement[] = [
      {
        sql: `CREATE TABLE session_handoff_staging(
      transfer_id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,session_id TEXT NOT NULL,
      digest TEXT NOT NULL,snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),membership_id TEXT NOT NULL)`
      }
    ];
    for (const table of tables)
      for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
        const ref = operation === 'DELETE' ? 'OLD' : 'NEW';
        const id = table === 'sessions' ? 'id' : 'session_id';
        statements.push({
          sql: `CREATE TRIGGER ${table}_authority_${operation.toLowerCase()} BEFORE ${operation} ON ${table}
        WHEN EXISTS(SELECT 1 FROM sync_handoffs h JOIN sync_handoff_local_owners o ON o.transfer_id=h.transfer_id
          WHERE h.resource_kind='session' AND h.resource_id=${ref}.${id} AND o.role='source'
          AND h.phase IN ('freezing','snapshot-ready','target-prepared','source-sealed','target-active','completed'))
        BEGIN SELECT RAISE(ABORT,'session_authority_frozen_or_sealed'); END`
        });
      }
    await this.db.migrate('session-authority-staging', 1, statements);
    // Drafts have no session binding until submission; its admission transaction is fenced there.
    await this.db.migrate(
      'session-authority-draft-fence-repair',
      1,
      ['insert', 'update', 'delete'].map((operation) => ({
        sql: `DROP TRIGGER IF EXISTS session_drafts_authority_${operation}`
      }))
    );
  }
  bindAccess(_check: (actor: SessionHandoffActor, id: string, write: boolean) => Promise<void>) {
    // SQL fences consult the same durable handoff records inside the mutation transaction.
  }
  coordinate<T>(actor: SessionHandoffActor, id: string, work: () => Promise<T>) {
    return this.db.coordinate(`session:${actor.tenantId}:${id}`, work);
  }
  async read(actor: SessionHandoffActor, id: string) {
    const session = await this.sessions.getSession(actor, id);
    if (
      !session ||
      session.ownerType !== 'human' ||
      session.ownerId !== actor.userId ||
      session.lifecycle === 'tombstoned'
    )
      throw new Error('session_handoff_not_owned');
    const members = await this.sessions.listMemberships(actor, id);
    if (
      members.some(
        (m) =>
          m.status === 'active' && m.principalType === 'human' && m.principalId !== actor.userId
      )
    )
      throw new Error('session_handoff_audience_denied');
    return session;
  }
  async assertQuiescent(actor: SessionHandoffActor, id: string) {
    await this.read(actor, id);
    if ((await this.sessions.listGoals(actor, id)).some((g) => g.status === 'active'))
      throw new Error('session_handoff_goal_active');
    if (
      (
        await this.db.query(
          "SELECT id FROM session_inputs WHERE session_id=? AND status NOT IN ('processed','rejected','failed','canceled','withdrawn') LIMIT 1",
          [id]
        )
      ).rows.length
    )
      throw new Error('session_handoff_inputs_unsettled');
    await this.deps.assertRunsStopped(actor, id);
  }
  async snapshot(actor: SessionHandoffActor, id: string) {
    const session = await this.read(actor, id);
    const sourceDeviceId = this.deps.nodeId();
    if (!sourceDeviceId) throw new Error('session_handoff_identity_unavailable');
    const snapshot = JSON.stringify({
      version: 1,
      sourceDeviceId,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      lifecycle: session.lifecycle,
      history: await this.deps.capture(actor, id)
    });
    sessionHandoffSnapshot(id, snapshot);
    return snapshot;
  }
  async assertVacant(_actor: SessionHandoffActor, id: string) {
    if ((await this.db.query('SELECT id FROM sessions WHERE id=?', [id])).rows.length)
      throw new Error('session_handoff_identity_conflict');
  }
  async stage(actor: SessionHandoffActor, id: string, transferId: string, snapshot: string) {
    const body = sessionHandoffSnapshot(id, snapshot);
    await this.deps.assertMaterials(actor, body.history.contentRefs);
    const digest = requireDefaultSessionsHash().sha256Hex(snapshot);
    await this.db.transaction([
      {
        sql: `INSERT INTO session_handoff_staging VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
      WHERE tenant_id=excluded.tenant_id AND owner_user_id=excluded.owner_user_id AND session_id=excluded.session_id
      AND digest=excluded.digest RETURNING transfer_id`,
        params: [transferId, actor.tenantId, actor.userId, id, digest, snapshot, newEntityId()],
        expectRows: 1
      }
    ]);
    return digest;
  }
  async activation(
    actor: SessionHandoffActor,
    id: string,
    transferId: string,
    digest: string
  ): Promise<SessionSqlStatement[]> {
    const row = (
      await this.db.query(
        `SELECT snapshot,membership_id FROM session_handoff_staging WHERE transfer_id=? AND tenant_id=? AND owner_user_id=? AND session_id=? AND digest=?`,
        [transferId, actor.tenantId, actor.userId, id, digest]
      )
    ).rows[0];
    if (!row) throw new Error('session_handoff_preparation_unavailable');
    const body = sessionHandoffSnapshot(id, String(row.snapshot));
    await this.deps.assertMaterials(actor, body.history.contentRefs);
    const origin = sessionImportOriginSchema.parse({
      version: 1,
      sourceDeviceId: body.sourceDeviceId,
      sourceSessionId: id,
      sourceVersion: body.history.revision,
      sourceDigest: `sha256:${digest}`,
      context: body.history.context
    });
    return [
      {
        sql: `INSERT INTO sessions(id,tenant_id,workspace_id,owner_type,owner_id,lifecycle,title,created_at,updated_at,import_origin)
      VALUES(?,?,?,'human',?,?,?,?,?,?) RETURNING id`,
        params: [
          id,
          actor.tenantId,
          this.deps.workspaceId,
          actor.userId,
          body.lifecycle,
          body.history.title,
          Date.parse(body.createdAt),
          Date.parse(body.updatedAt),
          JSON.stringify(origin)
        ],
        expectRows: 1
      },
      {
        sql: `INSERT INTO session_memberships(id,session_id,tenant_id,principal_type,principal_id,role,history_grant,status,policy_revision,created_at,updated_at)
        VALUES(?,?,?,'human',?,'owner',1,'active',0,?,?)`,
        params: [
          String(row.membership_id),
          id,
          actor.tenantId,
          actor.userId,
          Date.now(),
          Date.now()
        ]
      },
      { sql: 'DELETE FROM session_handoff_staging WHERE transfer_id=?', params: [transferId] }
    ];
  }
  async discard(actor: SessionHandoffActor, transferId: string) {
    await this.db.query(
      'DELETE FROM session_handoff_staging WHERE transfer_id=? AND tenant_id=? AND owner_user_id=?',
      [transferId, actor.tenantId, actor.userId]
    );
  }
}

export type SessionAuthorityHandoffPort = Pick<SqliteSessionHandoff, Exclude<keyof SqliteSessionHandoff, 'initialize'>>;
