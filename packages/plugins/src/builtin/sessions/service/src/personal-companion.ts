import type { PersonalDataOwner } from '@keeco/identity/portable';
import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { PgSessionStore } from './pg.js';
import { companionDay, companionGreetingPrompt } from './companion-greeting.js';

export interface CompanionActor {
  tenantId: string;
  userId: string;
}
export interface PersonalCompanion {
  sessionId: string;
}
export interface PersonalCompanionRepository {
  read(actor: CompanionActor, sessionId?: string): Promise<PersonalCompanion | null>;
  ensure(actor: CompanionActor): Promise<PersonalCompanion>;
  isSession(sessionId: string): Promise<boolean>;
  ownerOf(actor: CompanionActor): Promise<PersonalDataOwner | null>;
  visit(
    actor: CompanionActor,
    timeZone: string,
    now?: Date,
    retry?: boolean,
    canStart?: () => Promise<boolean>
  ): Promise<{ sessionId: string; text: string; token: string; afterInputSeq: number } | null>;
  handoffs(actor: CompanionActor): Promise<{ id: string; title: string }[]>;
  link(actor: CompanionActor, targetId: string): Promise<void>;
}
export class CompanionError extends Error {
  constructor(readonly code: 'companion_denied' | 'companion_conflict' | 'companion_unavailable') {
    super(code);
  }
}
type DB = Pick<Pool, 'query'> | PoolClient;
async function accountOf(db: DB, actor: CompanionActor): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT a.id FROM identity_accounts a
     JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     LEFT JOIN identity_tenants t ON t.id=u.tenant_id
     WHERE a.status='active' AND a.owner_user_id=u.id AND u.id=$1 AND u.tenant_id=$2
       AND (u.tenant_id='' OR (t.status='active' AND NOT t.sso_required))`,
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
  }>(
    `SELECT s.id AS session_id
     FROM session_aliases a JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
     JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active' AND m.role='owner'
     WHERE a.source_kind='personal-companion' AND a.source_id=$1 AND a.tenant_id=$3 AND ($4::text IS NULL OR s.id=$4)
     AND s.owner_type='human' AND s.owner_id=$2 AND s.lifecycle='open'
     AND NOT EXISTS(SELECT 1 FROM session_memberships other WHERE other.session_id=s.id AND other.status='active'
       AND (other.principal_type<>'human' OR other.principal_id<>$2))`,
    [accountId, actor.userId, actor.tenantId, sessionId ?? null]
  );
  const row = result.rows[0];
  return row ? { sessionId: row.session_id } : null;
}

/** Source binding and policy are Session-owned facts, not a second data/memory engine. */
export class PgPersonalCompanion {
  constructor(
    private readonly pool: Pool,
    private readonly workspaceId: string
  ) {}
  async ownerOf(actor: CompanionActor) {
    const accountId = await accountOf(this.pool, actor);
    return accountId ? { accountId } : null;
  }
  read(actor: CompanionActor, sessionId?: string) {
    return readPersonalCompanion(this.pool, actor, sessionId);
  }
  async visit(
    actor: CompanionActor,
    timeZone: string,
    now = new Date(),
    retry = false,
    canStart?: () => Promise<boolean>
  ) {
    // The catalog uses this pool too. Resolve outside the row transaction so
    // a one-connection pool cannot deadlock. Defer any refusal until needed:
    // an already accepted receipt must still replay if readiness is unavailable.
    const readiness = canStart
      ? await Promise.resolve()
          .then(canStart)
          .then(
            (available) => ({ available }),
            (error) => ({ error })
          )
      : { available: true };
    const ready = async () => {
      if ('error' in readiness) throw readiness.error;
      return readiness.available;
    };
    const day = companionDay(now, timeZone);
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const companion = await readPersonalCompanion(db, actor);
      if (!companion) throw new CompanionError('companion_denied');
      const session = (
        await db.query<{ next_input_seq: string; dispatch_paused: boolean }>(
          'SELECT next_input_seq,dispatch_paused FROM sessions WHERE id=$1 FOR UPDATE',
          [companion.sessionId]
        )
      ).rows[0]!;
      if (!(await readPersonalCompanion(db, actor)))
        throw new CompanionError('companion_unavailable');
      const previous = (
        await db.query<{
          payload: { text: string; token: string; day: string; afterInputSeq: number };
          occurred_at: Date;
        }>(
          `SELECT payload,occurred_at FROM session_events WHERE session_id=$1
         AND type='personal-companion.greeting-requested' ORDER BY seq DESC LIMIT 1`,
          [companion.sessionId]
        )
      ).rows[0];
      if (previous && companionDay(previous.occurred_at, timeZone) === day) {
        const submitted = (
          await db.query<{ failed: boolean }>(
            `SELECT (i.status IN ('rejected','withdrawn') OR r.status IN ('failed','canceled')) IS TRUE AS failed
           FROM session_submissions sub JOIN session_inputs i ON i.id=sub.input_id
           LEFT JOIN agent_runs r ON r.session_id=i.session_id AND r.idempotency_key='session-input:' || i.id
           WHERE sub.tenant_id=$1 AND sub.actor_id=$2 AND sub.submission_token=$3`,
            [actor.tenantId, companion.sessionId, previous.payload.token]
          )
        ).rows[0];
        // A prepared greeting may never have reached admission (for example,
        // before a default model was configured). Do not replay it over newer
        // conversation input. Accepted receipts, including failures, still replay.
        if (!submitted && Number(session.next_input_seq) - 1 !== previous.payload.afterInputSeq) {
          await db.query('COMMIT');
          return null;
        }
        if (!retry || !submitted?.failed || !(await ready())) {
          if (!submitted && !(await ready())) {
            await db.query('COMMIT');
            return null;
          }
          await db.query('COMMIT');
          return { sessionId: companion.sessionId, ...previous.payload };
        }
      }
      // Do not interrupt or queue a greeting behind a conversation already in progress.
      const busy =
        session.dispatch_paused ||
        (
          await db.query(
            `SELECT 1 FROM session_inputs i WHERE i.session_id=$1 AND
          (i.status IN ('accepted','queued','attached') OR EXISTS (
            SELECT 1 FROM agent_runs r WHERE r.session_id=i.session_id
              AND r.idempotency_key='session-input:' || i.id AND r.status IN ('pending','running','canceling'))) LIMIT 1`,
            [companion.sessionId]
          )
        ).rowCount;
      if (busy) {
        await db.query('COMMIT');
        return null;
      }
      if (!(await ready())) {
        await db.query('COMMIT');
        return null;
      }
      const accountId = await accountOf(db, actor);
      const activity = (
        await db.query<{ last_at: Date | null; recent: number; empty: boolean }>(
          `WITH interactions AS (
            SELECT *, CASE WHEN actor_type='human' THEN actor_id
              WHEN actor_type='service' AND authority_ceiling->>'trigger'='surface-response'
                AND authority_ceiling#>>'{onBehalfOf,source}'='http-session'
              THEN authority_ceiling#>>'{onBehalfOf,userId}' END AS user_id
            FROM session_inputs
          ) SELECT max(i.created_at) AS last_at,
          count(*) FILTER (WHERE i.created_at >= $3::timestamptz-interval '7 days')::int AS recent,
          NOT EXISTS(SELECT 1 FROM interactions ci WHERE ci.session_id=$2 AND ci.user_id IS NOT NULL
            AND ci.kind<>'context' AND ci.status NOT IN ('rejected','withdrawn')) AS empty
         FROM interactions i JOIN identity_account_memberships a ON a.user_id=i.user_id
         JOIN identity_users u ON u.id=a.user_id AND u.status='active'
         JOIN identity_tenants t ON t.id=a.tenant_id AND t.status='active'
         WHERE a.account_id=$1 AND a.status='linked' AND i.user_id IS NOT NULL
         AND i.kind<>'context' AND i.status NOT IN ('rejected','withdrawn') AND i.created_at<=$3
         AND EXISTS(SELECT 1 FROM session_memberships m WHERE m.session_id=i.session_id
           AND m.principal_type='human' AND m.principal_id=i.user_id AND m.status='active')`,
          [accountId, companion.sessionId, now]
        )
      ).rows[0]!;
      const lastInteraction = activity.last_at;
      const text = companionGreetingPrompt({
        now,
        timeZone,
        lastInteraction,
        interactionsLast7Days: activity.recent,
        empty: activity.empty
      });
      const eventId = newEntityId();
      const payload = {
        text,
        day,
        timeZone,
        token: 'companion-greeting:' + eventId,
        afterInputSeq: Number(session.next_input_seq) - 1
      };
      await db.query(
        `WITH changed AS (UPDATE sessions SET next_event_seq=next_event_seq+1
        WHERE id=$1 RETURNING id,next_event_seq)
        INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
        SELECT id,next_event_seq-1,$2,'personal-companion',id,$2,'service',$3,'personal-companion.greeting-requested',$4,$5 FROM changed`,
        [companion.sessionId, eventId, companion.sessionId, payload, now]
      );
      await db.query('COMMIT');
      return { sessionId: companion.sessionId, ...payload };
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
  async ensure(actor: CompanionActor): Promise<PersonalCompanion> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const accountId = await accountOf(db, actor);
      if (!accountId) throw new CompanionError('companion_denied');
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
          VALUES($1,$2,$3,'human',$4,'KeeCo','manual')`,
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
