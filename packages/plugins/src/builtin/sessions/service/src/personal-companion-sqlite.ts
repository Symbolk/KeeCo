import { newEntityId } from '@keeco/ids';
import { SqliteSessionStore, type SessionSqliteDatabase } from './sqlite.js';
import {
  CompanionError,
  type CompanionActor,
  type PersonalCompanionRepository
} from './personal-companion.js';
import { companionDay, companionGreetingPrompt } from './companion-greeting.js';

/** Device owner aliases retain the existing Session and human membership identities. */
export class SqlitePersonalCompanion implements PersonalCompanionRepository {
  private ownerPoliciesReady: Promise<void> | undefined;
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly store: SqliteSessionStore,
    private readonly workspaceId: string
  ) {}
  private ensureOwnerPolicies() {
    // Only migration initialization is shared. Live identity and session access
    // are still read on every request; an unsuccessful initialization can retry.
    return (this.ownerPoliciesReady ??= this.migrateOwnerPolicies().catch((error: unknown) => {
      this.ownerPoliciesReady = undefined;
      throw error;
    }));
  }
  private async migrateOwnerPolicies() {
    await this.db.coordinate('companion-owner-policies:migration', async () => {
      const version = Number(
        (
          await this.db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
            'companion-owner-alias'
          ])
        ).rows[0]?.version ?? 0
      );
      if (version === 1)
        await this.db.migrate('companion-owner-alias', 1, [
          {
            sql: `UPDATE session_aliases SET source_id=(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=source_id) WHERE source_kind='personal-companion' AND source_id IN (SELECT account_id FROM host_owner_legacy_accounts)`
          }
        ]);
      const goals = [
        {
          sql: `CREATE TABLE companion_goal_owner_backup (
        goal_id TEXT PRIMARY KEY, authorization TEXT NOT NULL, revision INTEGER NOT NULL)`
        },
        {
          sql: `INSERT INTO companion_goal_owner_backup
        SELECT g.id,g.authorization,g.revision FROM session_goals g
        JOIN sessions s ON s.id=g.session_id AND s.tenant_id=g.tenant_id
        JOIN host_owners h ON h.tenant_id=s.tenant_id AND h.owner_user_id=s.owner_id
        JOIN host_owner_legacy_accounts l ON l.owner_id=h.owner_id
          AND l.account_id=json_extract(g.authorization,'$.companionPolicy.accountId')
        JOIN session_aliases a ON a.session_id=s.id AND a.tenant_id=s.tenant_id
          AND a.source_kind='personal-companion' AND a.source_id=h.owner_id
        WHERE json_extract(g.authorization,'$.principalId')=h.owner_user_id
          AND json_type(g.authorization,'$.companionPolicy.ownerId') IS NULL`
        },
        {
          sql: `UPDATE session_goals SET authorization=json_set(
        json_remove(authorization,'$.companionPolicy.accountId'),
        '$.companionPolicy.ownerId',(SELECT owner_id FROM host_owner_legacy_accounts
          WHERE account_id=json_extract(session_goals.authorization,'$.companionPolicy.accountId'))),
        revision=revision+1 WHERE id IN (SELECT goal_id FROM companion_goal_owner_backup)`
        }
      ];
      if (version > 0) {
        // Keep the recorded checksums of installations already on the original migrations.
        await this.db.migrate('companion-owner-alias', 2, goals);
        return;
      }
      // New upgrades retain every historical alias. A canonical alias may be added
      // only for a session belonging to the same tenant and human. Distinct sessions
      // claiming one canonical key collide and roll back the whole migration.
      await this.db.migrate('companion-owner-history', 1, [
        {
          sql: `INSERT INTO session_aliases(tenant_id,source_kind,source_id,session_id,created_at)
            SELECT h.tenant_id,'personal-companion',h.owner_id,s.id,MIN(a.created_at)
            FROM host_owners h JOIN host_owner_legacy_accounts l ON l.owner_id=h.owner_id
            JOIN session_aliases a ON a.tenant_id=h.tenant_id AND a.source_kind='personal-companion' AND a.source_id=l.account_id
            JOIN sessions s ON s.tenant_id=h.tenant_id AND s.id=a.session_id AND s.owner_type='human' AND s.owner_id=h.owner_user_id
            WHERE NOT EXISTS (SELECT 1 FROM session_aliases canonical WHERE canonical.tenant_id=h.tenant_id
              AND canonical.source_kind='personal-companion' AND canonical.source_id=h.owner_id AND canonical.session_id=s.id)
            GROUP BY h.tenant_id,h.owner_id,s.id`
        },
        ...goals
      ]);
    });
  }
  async ownerOf(actor: CompanionActor) {
    await this.ensureOwnerPolicies();
    const row = (
      await this.db.query(
        `SELECT h.owner_id FROM host_owners h
      JOIN identity_users u ON u.id=h.owner_user_id AND u.status='active'
      JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
      WHERE h.tenant_id=? AND h.owner_user_id=?`,
        [actor.tenantId, actor.userId]
      )
    ).rows[0];
    return row ? { ownerId: String(row.owner_id) } : null;
  }
  async read(actor: CompanionActor, sessionId?: string) {
    const ownerId = (await this.ownerOf(actor))?.ownerId;
    if (!ownerId) return null;
    const row = (
      await this.db.query(
        `SELECT s.id FROM session_aliases a JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
      JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=? AND m.status='active' AND m.role='owner'
      WHERE a.source_kind='personal-companion' AND a.source_id=? AND a.tenant_id=?
      AND s.owner_type='human' AND s.owner_id=? AND s.lifecycle='open'
      AND NOT EXISTS(SELECT 1 FROM session_memberships other WHERE other.session_id=s.id AND other.status='active' AND (other.principal_type<>'human' OR other.principal_id<>?))`,
        [actor.userId, ownerId, actor.tenantId, actor.userId, actor.userId]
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
    const ownerId = (await this.ownerOf(actor))?.ownerId;
    if (!ownerId) throw new CompanionError('companion_denied');
    return this.db.coordinate(`personal-companion:${ownerId}`, async () => {
      const existing = await this.read(actor);
      if (existing) return existing;
      if (
        (
          await this.db.query(
            "SELECT 1 FROM session_aliases WHERE tenant_id=? AND source_kind='personal-companion' AND source_id=?",
            [actor.tenantId, ownerId]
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
        title: 'KeeCo',
        now: new Date(),
        aliases: [{ sourceKind: 'personal-companion', sourceId: ownerId }]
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
