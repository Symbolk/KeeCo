import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { PgSessionStore } from './pg.js';
import { companionDay, composeCompanionGreeting } from './companion-greeting.js';

export const companionGreeting = '你希望我怎样配合你？';
export interface CompanionActor {
  tenantId: string;
  userId: string;
}
export interface PersonalCompanion {
  sessionId: string;
  autoRemember: boolean;
  revision: number;
  greeting: string;
}
export class CompanionError extends Error {
  constructor(
    readonly code: 'personal_space_required' | 'companion_conflict' | 'companion_unavailable'
  ) {
    super(code);
  }
}
type DB = Pick<Pool, 'query'> | PoolClient;
async function accountOf(db: DB, actor: CompanionActor): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT a.id FROM identity_accounts a
     JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='personal' AND t.status='active'
     WHERE a.status='active' AND a.authentication_mode='account' AND u.id=$1 AND u.tenant_id=$2`,
    [actor.userId, actor.tenantId]
  );
  return result.rows.length === 1 ? result.rows[0]!.id : null;
}

/** Re-resolve ownership and audience on every call; never accept an account ID from a model/UI. */
export async function readPersonalCompanion(
  db: DB,
  actor: CompanionActor,
  sessionId?: string
): Promise<PersonalCompanion | null> {
  const accountId = await accountOf(db, actor);
  if (!accountId) return null;
  const result = await db.query<{
    session_id: string;
    policy: Omit<PersonalCompanion, 'sessionId'>;
    greeting: string | null;
  }>(
    `SELECT s.id AS session_id, policy.payload AS policy,
     (SELECT payload->>'text' FROM session_events WHERE session_id=s.id AND type='personal-companion.greeted' ORDER BY seq DESC LIMIT 1) AS greeting
     FROM session_aliases a JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
     JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active' AND m.role='owner'
     JOIN LATERAL (SELECT payload FROM session_events WHERE session_id=s.id AND type='personal-companion.configured' ORDER BY seq DESC LIMIT 1) policy ON true
     WHERE a.source_kind='personal-companion' AND a.source_id=$1 AND a.tenant_id=$3 AND ($4::text IS NULL OR s.id=$4)
     AND s.owner_type='human' AND s.owner_id=$2 AND s.lifecycle='open'
     AND NOT EXISTS(SELECT 1 FROM session_memberships other WHERE other.session_id=s.id AND other.status='active'
       AND (other.principal_type<>'human' OR other.principal_id<>$2))`,
    [accountId, actor.userId, actor.tenantId, sessionId ?? null]
  );
  const row = result.rows[0];
  return row
    ? {
        sessionId: row.session_id,
        autoRemember: row.policy.autoRemember,
        revision: row.policy.revision,
        greeting: row.greeting ?? companionGreeting
      }
    : null;
}

/** Source binding and policy are Session-owned facts, not a second data/memory engine. */
export class PgPersonalCompanion {
  constructor(
    private readonly pool: Pool,
    private readonly workspaceId: string
  ) {}
  read(actor: CompanionActor, sessionId?: string) {
    return readPersonalCompanion(this.pool, actor, sessionId);
  }
  async visit(actor: CompanionActor, timeZone: string, now = new Date()) {
    const day = companionDay(now, timeZone);
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const companion = await readPersonalCompanion(db, actor);
      if (!companion) throw new CompanionError('personal_space_required');
      await db.query('SELECT id FROM sessions WHERE id=$1 FOR UPDATE', [companion.sessionId]);
      if (!(await readPersonalCompanion(db, actor)))
        throw new CompanionError('companion_unavailable');
      const previous = (
        await db.query<{ payload: { text: string }; occurred_at: Date }>(
          `SELECT payload,occurred_at FROM session_events WHERE session_id=$1
         AND type='personal-companion.greeted' ORDER BY seq DESC LIMIT 1`,
          [companion.sessionId]
        )
      ).rows[0];
      if (previous && companionDay(previous.occurred_at, timeZone) === day) {
        await db.query('COMMIT');
        return { text: previous.payload.text, day };
      }
      const accountId = await accountOf(db, actor);
      const activity = (
        await db.query<{ last_at: Date | null; recent: number; empty: boolean }>(
          `SELECT max(i.created_at) AS last_at,
          count(*) FILTER (WHERE i.created_at >= $3::timestamptz-interval '7 days')::int AS recent,
          NOT EXISTS(SELECT 1 FROM session_inputs ci WHERE ci.session_id=$2 AND ci.actor_type='human'
            AND ci.kind<>'context' AND ci.status NOT IN ('rejected','withdrawn')) AS empty
         FROM session_inputs i JOIN identity_account_memberships a ON a.user_id=i.actor_id
         JOIN identity_users u ON u.id=a.user_id AND u.status='active'
         JOIN identity_tenants t ON t.id=a.tenant_id AND t.status='active'
         WHERE a.account_id=$1 AND a.status='linked' AND i.actor_type='human'
         AND i.kind<>'context' AND i.status NOT IN ('rejected','withdrawn') AND i.created_at<=$3
         AND EXISTS(SELECT 1 FROM session_memberships m WHERE m.session_id=i.session_id
           AND m.principal_type='human' AND m.principal_id=i.actor_id AND m.status='active')`,
          [accountId, companion.sessionId, now]
        )
      ).rows[0]!;
      const lastInteraction =
        [activity.last_at, previous?.occurred_at]
          .filter((value): value is Date => !!value)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const text = composeCompanionGreeting({
        now,
        timeZone,
        lastInteraction,
        interactionsLast7Days: activity.recent,
        empty: activity.empty
      });
      const eventId = newEntityId();
      await db.query(
        `WITH changed AS (UPDATE sessions SET next_event_seq=next_event_seq+1
        WHERE id=$1 RETURNING id,next_event_seq)
        INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
        SELECT id,next_event_seq-1,$2,'personal-companion',id,$2,'human',$3,'personal-companion.greeted',$4,$5 FROM changed`,
        [
          companion.sessionId,
          eventId,
          actor.userId,
          {
            text,
            day,
            timeZone,
            lastInteractionAt: lastInteraction?.toISOString() ?? null,
            interactionsLast7Days: activity.recent
          },
          now
        ]
      );
      await db.query('COMMIT');
      return { text, day };
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }
  async isSession(sessionId: string): Promise<boolean> {
    return !!(
      await this.pool.query(
        "SELECT 1 FROM session_aliases WHERE session_id=$1 AND source_kind='personal-companion'",
        [sessionId]
      )
    ).rowCount;
  }
  private async policy(db: PoolClient, actor: CompanionActor, companion: PersonalCompanion) {
    const eventId = newEntityId();
    const { sessionId, ...payload } = companion;
    await db.query(
      `WITH changed AS (UPDATE sessions SET next_event_seq=next_event_seq+1,updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *)
      INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
      SELECT id,next_event_seq-1,$3,'personal-companion',id,$3,'human',$4,'personal-companion.configured',$5,now() FROM changed`,
      [sessionId, actor.tenantId, eventId, actor.userId, payload]
    );
  }
  async ensure(actor: CompanionActor): Promise<PersonalCompanion> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const accountId = await accountOf(db, actor);
      if (!accountId) throw new CompanionError('personal_space_required');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'personal-companion:' + accountId
      ]);
      const existing = await db.query(
        "SELECT 1 FROM session_aliases WHERE tenant_id=$1 AND source_kind='personal-companion' AND source_id=$2",
        [actor.tenantId, accountId]
      );
      if (!existing.rowCount) {
        const sessionId = newEntityId();
        await db.query(
          `INSERT INTO sessions(id,tenant_id,workspace_id,owner_type,owner_id,title,title_source)
          VALUES($1,$2,$3,'human',$4,'交心','manual')`,
          [sessionId, actor.tenantId, this.workspaceId, actor.userId]
        );
        await db.query(
          `INSERT INTO session_memberships(id,session_id,tenant_id,principal_type,principal_id,role,history_grant,status)
          VALUES($1,$2,$3,'human',$4,'owner',true,'active')`,
          [newEntityId(), sessionId, actor.tenantId, actor.userId]
        );
        await db.query(
          `INSERT INTO session_aliases(tenant_id,source_kind,source_id,session_id)
          VALUES($1,'personal-companion',$2,$3)`,
          [actor.tenantId, accountId, sessionId]
        );
        await this.policy(db, actor, {
          sessionId,
          autoRemember: true,
          revision: 1,
          greeting: companionGreeting
        });
      }
      const result = await readPersonalCompanion(db, actor);
      if (!result) throw new CompanionError('companion_unavailable');
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }
  async configure(
    actor: CompanionActor,
    input: { autoRemember: boolean; expectedRevision: number }
  ) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const current = await readPersonalCompanion(db, actor);
      if (!current) throw new CompanionError('personal_space_required');
      await db.query('SELECT id FROM sessions WHERE id=$1 FOR UPDATE', [current.sessionId]);
      const latest = await readPersonalCompanion(db, actor);
      if (!latest || latest.revision !== input.expectedRevision)
        throw new CompanionError('companion_conflict');
      const result = { ...latest, autoRemember: input.autoRemember, revision: latest.revision + 1 };
      await this.policy(db, actor, result);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }
  async handoffs(actor: CompanionActor) {
    const current = await this.read(actor);
    if (!current) return [];
    return (
      await this.pool.query<{ id: string; title: string }>(
        `SELECT s.id,s.title FROM session_events h
      JOIN sessions s ON s.id=h.payload->>'sessionId' AND s.tenant_id=$2 AND s.lifecycle<>'tombstoned'
      JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active'
      WHERE h.session_id=$1 AND h.type='personal-companion.handoff' ORDER BY h.seq DESC LIMIT 20`,
        [current.sessionId, actor.tenantId, actor.userId]
      )
    ).rows;
  }
  async link(actor: CompanionActor, targetId: string) {
    const current = await this.read(actor);
    if (!current) throw new CompanionError('companion_unavailable');
    const target = (
      await this.pool.query(
        `SELECT id FROM sessions WHERE id=$1 AND tenant_id=$2 AND owner_type='human' AND owner_id=$3 AND id<>$4`,
        [targetId, actor.tenantId, actor.userId, current.sessionId]
      )
    ).rows[0];
    if (!target) throw new CompanionError('companion_unavailable');
    await new PgSessionStore(this.pool).appendEvents(
      { tenantId: actor.tenantId },
      current.sessionId,
      [
        {
          eventId: newEntityId(),
          type: 'personal-companion.handoff',
          source: { kind: 'personal-companion.handoff', id: current.sessionId, eventId: targetId },
          actor: { type: 'human', id: actor.userId },
          payload: { sessionId: targetId },
          occurredAt: new Date()
        }
      ]
    );
  }
}
