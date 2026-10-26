import { newEntityId } from '@keeco/ids';
import { SqliteSessionStore, type SessionSqliteDatabase } from './sqlite.js';
import {
  CompanionError,
  type CompanionActor,
  type PersonalCompanionRepository
} from './personal-companion.js';
import { companionDay, companionGreetingPrompt } from './companion-greeting.js';

/** Same account alias and Session owner as PostgreSQL; SQLite only adapts persistence. */
export class SqlitePersonalCompanion implements PersonalCompanionRepository {
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly store: SqliteSessionStore,
    private readonly workspaceId: string
  ) {}
  async accountOf(actor: CompanionActor) {
    const rows = (
      await this.db.query(
        `SELECT a.id FROM identity_accounts a
      JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
      JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
      WHERE a.status='active' AND a.owner_user_id=u.id AND u.id=? AND u.tenant_id=?`,
        [actor.userId, actor.tenantId]
      )
    ).rows;
    return rows.length === 1 ? String(rows[0]!['id']) : null;
  }
  async read(actor: CompanionActor, sessionId?: string) {
    const account = await this.accountOf(actor);
    if (!account) return null;
    const row = (
      await this.db.query(
        `SELECT s.id FROM session_aliases a JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
      JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=? AND m.status='active' AND m.role='owner'
      WHERE a.source_kind='personal-companion' AND a.source_id=? AND a.tenant_id=?
      AND s.owner_type='human' AND s.owner_id=? AND s.lifecycle='open'
      AND NOT EXISTS(SELECT 1 FROM session_memberships other WHERE other.session_id=s.id AND other.status='active' AND (other.principal_type<>'human' OR other.principal_id<>?))`,
        [actor.userId, account, actor.tenantId, actor.userId, actor.userId]
      )
    ).rows[0];
    return row && (!sessionId || row['id'] === sessionId) ? { sessionId: String(row['id']) } : null;
  }
  async isSession(sessionId: string) {
    return (
      (
        await this.db.query(
          "SELECT 1 FROM session_aliases WHERE session_id=? AND source_kind='personal-companion'",
          [sessionId]
        )
      ).rows.length > 0
    );
  }
  async ensure(actor: CompanionActor) {
    const account = await this.accountOf(actor);
    if (!account) throw new CompanionError('companion_denied');
    return this.db.coordinate(`personal-companion:${account}`, async () => {
      const existing = await this.read(actor);
      if (existing) return existing;
      if (
        (
          await this.db.query(
            "SELECT 1 FROM session_aliases WHERE tenant_id=? AND source_kind='personal-companion' AND source_id=?",
            [actor.tenantId, account]
          )
        ).rows.length
      )
        throw new CompanionError('companion_unavailable');
      await this.store.createSession({
        sessionId: newEntityId(),
        tenantId: actor.tenantId,
        workspaceId: this.workspaceId,
        ownerType: 'human',
        ownerId: actor.userId,
        title: '知伴',
        now: new Date(),
        aliases: [{ sourceKind: 'personal-companion', sourceId: account }]
      });
      const created = await this.read(actor);
      if (!created) throw new CompanionError('companion_unavailable');
      return created;
    });
  }
  async visit(
    actor: CompanionActor,
    timeZone: string,
    now = new Date(),
    retry = false,
    canStart?: () => Promise<boolean>
  ) {
    let readiness: Promise<boolean> | undefined;
    const ready = () => (readiness ??= canStart ? canStart() : Promise.resolve(true));
    const companion = await this.read(actor);
    if (!companion) throw new CompanionError('companion_denied');
    return this.db.coordinate(`companion-greeting:${companion.sessionId}`, async () => {
      const session = await this.store.getSession(
        { tenantId: actor.tenantId },
        companion.sessionId
      );
      if (!session || !(await this.read(actor, session.id)))
        throw new CompanionError('companion_denied');
      const previous = (
        await this.db.query(
          "SELECT payload,occurred_at FROM session_events WHERE session_id=? AND type='personal-companion.greeting-requested' ORDER BY seq DESC LIMIT 1",
          [session.id]
        )
      ).rows[0];
      if (
        previous &&
        companionDay(new Date(Number(previous['occurred_at'])), timeZone) ===
          companionDay(now, timeZone)
      ) {
        const payload = JSON.parse(String(previous['payload'])) as {
          text: string;
          token: string;
          afterInputSeq: number;
        };
        const submitted = (
          await this.db.query(
            `SELECT CASE WHEN i.status IN ('rejected','withdrawn') OR r.status IN ('failed','canceled') THEN 1 ELSE 0 END AS failed
           FROM session_submissions sub JOIN session_inputs i ON i.id=sub.input_id
           LEFT JOIN agent_runs r ON r.session_id=i.session_id AND r.idempotency_key='session-input:' || i.id
           WHERE sub.tenant_id=? AND sub.actor_id=? AND sub.submission_token=?`,
            [actor.tenantId, companion.sessionId, payload.token]
          )
        ).rows[0];
        if (!submitted && session.nextInputSeq - 1 !== payload.afterInputSeq) return null;
        if (!retry || !submitted?.['failed'] || !(await ready())) {
          if (!submitted && !(await ready())) return null;
          return { ...companion, ...payload };
        }
      }
      if (
        session.dispatchPaused ||
        (
          await this.db.query(
            "SELECT 1 FROM session_inputs WHERE session_id=? AND status IN ('accepted','queued','attached') LIMIT 1",
            [session.id]
          )
        ).rows.length
      )
        return null;
      if (!(await ready())) return null;
      const activity = (
        await this.db.query(
          `SELECT max(created_at) AS last_at, sum(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS recent FROM session_inputs WHERE session_id=? AND actor_type='human' AND kind<>'context' AND status NOT IN ('rejected','withdrawn')`,
          [now.getTime() - 7 * 86400000, session.id]
        )
      ).rows[0]!;
      const eventId = newEntityId();
      const payload = {
        text: companionGreetingPrompt({
          now,
          timeZone,
          lastInteraction: activity['last_at'] ? new Date(Number(activity['last_at'])) : null,
          interactionsLast7Days: Number(activity['recent']),
          empty: !activity['last_at']
        }),
        token: `companion-greeting:${eventId}`,
        afterInputSeq: session.nextInputSeq - 1
      };
      await this.store.appendEvents({ tenantId: actor.tenantId }, session.id, [
        {
          eventId,
          type: 'personal-companion.greeting-requested',
          source: { kind: 'personal-companion', id: session.id, eventId },
          actor: { type: 'service', id: session.id },
          payload,
          occurredAt: now
        }
      ]);
      return { ...companion, ...payload };
    });
  }
  async handoffs(actor: CompanionActor) {
    const current = await this.read(actor);
    if (!current) return [];
    return (
      await this.db.query(
        `SELECT s.id,s.title FROM session_events h JOIN sessions s ON s.id=json_extract(h.payload,'$.sessionId') AND s.tenant_id=? AND s.lifecycle<>'tombstoned' JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=? AND m.status='active' WHERE h.session_id=? AND h.type='personal-companion.handoff' ORDER BY h.seq DESC LIMIT 20`,
        [actor.tenantId, actor.userId, current.sessionId]
      )
    ).rows.map((row) => ({ id: String(row['id']), title: String(row['title']) }));
  }
  async link(actor: CompanionActor, targetId: string) {
    const current = await this.read(actor);
    const target = await this.store.getSession({ tenantId: actor.tenantId }, targetId);
    if (
      !current ||
      !target ||
      target.ownerType !== 'human' ||
      target.ownerId !== actor.userId ||
      target.id === current.sessionId
    )
      throw new CompanionError('companion_denied');
    await this.store.appendEvents({ tenantId: actor.tenantId }, current.sessionId, [
      {
        eventId: newEntityId(),
        type: 'personal-companion.handoff',
        source: { kind: 'personal-companion.handoff', id: current.sessionId, eventId: targetId },
        actor: { type: 'human', id: actor.userId },
        payload: { sessionId: targetId },
        occurredAt: new Date()
      }
    ]);
  }
}
