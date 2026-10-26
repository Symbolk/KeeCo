import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { pgExecutor, pgTransaction } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { sessionImportOriginSchema } from '@keeco/contracts';
import type { PgSessionStore } from './pg.js';
import type { SessionSqlStatement } from './sqlite.js';
import {
  sessionHandoffSnapshot,
  type SessionHandoffActor,
  type SessionHandoffDependencies,
  type SessionAuthorityHandoffPort
} from './authority-handoff-sqlite.js';

/** Original Session publication; transport never inserts executable history. */
export class PgSessionHandoff implements SessionAuthorityHandoffPort {
  constructor(
    private readonly pool: Pool,
    private readonly sessions: PgSessionStore,
    private readonly deps: SessionHandoffDependencies
  ) {}
  bindAccess(_check: (actor: SessionHandoffActor, id: string, write: boolean) => Promise<void>) {
    // Durable SQL fences protect every Session/Run writer, including other adapters.
  }
  coordinate<T>(_actor: SessionHandoffActor, id: string, work: () => Promise<T>) {
    return pgTransaction(this.pool, async (db) => {
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('session-authority:' || $1,0))",
        [id]
      );
      return work();
    });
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
        await pgExecutor(this.pool).query(
          "SELECT id FROM session_inputs WHERE session_id=$1 AND status NOT IN ('processed','rejected','failed','canceled','withdrawn') LIMIT 1",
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
    if (
      (await pgExecutor(this.pool).query('SELECT id FROM sessions WHERE id=$1', [id])).rows.length
    )
      throw new Error('session_handoff_identity_conflict');
  }
  async stage(actor: SessionHandoffActor, id: string, transferId: string, snapshot: string) {
    const body = sessionHandoffSnapshot(id, snapshot);
    await this.deps.assertMaterials(actor, body.history.contentRefs);
    const digest = createHash('sha256').update(snapshot).digest('hex');
    const result = await pgExecutor(this.pool).query(
      `INSERT INTO session_handoff_staging(transfer_id,tenant_id,owner_user_id,session_id,digest,snapshot,membership_id)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
      WHERE session_handoff_staging.tenant_id=excluded.tenant_id AND session_handoff_staging.owner_user_id=excluded.owner_user_id
      AND session_handoff_staging.session_id=excluded.session_id AND session_handoff_staging.digest=excluded.digest RETURNING transfer_id`,
      [transferId, actor.tenantId, actor.userId, id, digest, snapshot, newEntityId()]
    );
    if (result.rowCount !== 1) throw new Error('session_handoff_preparation_conflict');
    return digest;
  }
  async activation(
    actor: SessionHandoffActor,
    id: string,
    transferId: string,
    digest: string
  ): Promise<SessionSqlStatement[]> {
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT snapshot,membership_id FROM session_handoff_staging
      WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND session_id=$4 AND digest=$5`,
        [transferId, actor.tenantId, actor.userId, id, digest]
      )
    ).rows[0];
    if (!row || createHash('sha256').update(row.snapshot).digest('hex') !== digest)
      throw new Error('session_handoff_preparation_unavailable');
    const body = sessionHandoffSnapshot(id, row.snapshot);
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
        VALUES($1,$2,$3,'human',$4,$5,$6,$7,$8,$9) RETURNING id`,
        params: [
          id,
          actor.tenantId,
          this.deps.workspaceId,
          actor.userId,
          body.lifecycle,
          body.history.title,
          body.createdAt,
          body.updatedAt,
          JSON.stringify(origin)
        ],
        expectRows: 1
      },
      {
        sql: `INSERT INTO session_memberships(id,session_id,tenant_id,principal_type,principal_id,role,history_grant,status,policy_revision)
        VALUES($1,$2,$3,'human',$4,'owner',true,'active',0)`,
        params: [String(row.membership_id), id, actor.tenantId, actor.userId],
        expectRows: 1
      },
      {
        sql: 'DELETE FROM session_handoff_staging WHERE transfer_id=$1',
        params: [transferId],
        expectRows: 1
      }
    ];
  }
  async discard(actor: SessionHandoffActor, transferId: string) {
    await pgExecutor(this.pool).query(
      'DELETE FROM session_handoff_staging WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3',
      [transferId, actor.tenantId, actor.userId]
    );
  }
}
