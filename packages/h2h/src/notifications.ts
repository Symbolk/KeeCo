import type { Pool } from 'pg';
import type { NotificationService } from '@keeco/notification-service';
import {
  companionSettingsSchema,
  defaultCompanionSettings,
  sessionGoalAttentionSchema,
  type CompanionNotificationHost
} from '@keeco/contracts';
import { companionNotificationAllowed, companionNotificationsQuiet } from './settings.js';
import type { CompanionActor } from '@keeco/session';
import { companionPolicyReader, type CompanionPolicyReader } from './execution.js';

type Row = Record<string, unknown>;
type Query = (sql: string, values: (string | number)[]) => Promise<Row[]>;
const json = <T = unknown>(value: unknown): T =>
  (typeof value === 'string' ? JSON.parse(value) : value) as T;
const snippet = (text: string) => [...text].slice(0, 1800).join('');

/** Read durable current facts, publish through the existing notification owner.
 * No model calls, task execution, new session authority or client-driven scheduling. */
export class CompanionNotifications {
  private cursors = { goal: '', question: '' };
  private running = false;
  constructor(
    private readonly options: {
      query: Query;
      ownership?: 'local-owner' | 'account';
      resolveLegacyPolicy?: CompanionPolicyReader['resolveLegacyPolicy'];
      notifications: Pick<NotificationService, 'create'>;
      readable(actor: CompanionActor, sessionId: string): Promise<unknown>;
      onError(error: unknown): void;
      now?: () => Date;
      push?: { pump(): Promise<void> };
      system?: CompanionNotificationHost & {
        actor(): Promise<{ ownerId: string; tenantId: string; userId: string } | null>;
      };
    }
  ) {}
  static sqlite(
    db: { query(sql: string, params: (string | number)[]): Promise<{ rows: Row[] }> },
    options: Omit<ConstructorParameters<typeof CompanionNotifications>[0], 'query'>
  ) {
    return new CompanionNotifications({
      ...options,
      ownership: 'local-owner',
      resolveLegacyPolicy: companionPolicyReader(
        async (sql, params) => (await db.query(sql, params)).rows,
        'local-owner'
      ).resolveLegacyPolicy!,
      query: async (sql, params) =>
        (await db.query(sql.replace(/\bsubject_id\b/g, 'owner_id'), params)).rows.map((row) => {
          const { owner_id, ...rest } = row;
          return owner_id === undefined ? row : { ...rest, subject_id: owner_id };
        })
    });
  }
  static postgres(
    pool: Pool,
    options: Omit<ConstructorParameters<typeof CompanionNotifications>[0], 'query'>
  ) {
    return new CompanionNotifications({
      ...options,
      query: async (sql, params) => {
        let n = 0;
        return (
          await pool.query(
            sql.replace(/\bsubject_id\b/g, 'account_id').replace(/\?/g, () => `$${++n}`),
            params
          )
        ).rows.map((row: Row) => {
          const { account_id, ...rest } = row;
          return account_id === undefined ? row : { ...rest, subject_id: account_id };
        });
      }
    });
  }
  async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (const kind of ['goal', 'question'] as const) {
        const goal = kind === 'goal';
        const id = goal ? 'g.id' : 'g.question_id';
        const source = goal
          ? "'companion:goal:' || g.id || ':' || CAST(g.revision AS text)"
          : "'companion:question:' || g.question_id";
        const rows = await this.options.query(
          `SELECT g.*,s.owner_id AS user_id,a.source_id AS subject_id,c.settings,
          ${source} AS notification_source,${id} AS candidate_id
          FROM ${goal ? 'session_goals' : 'session_questions'} g
          JOIN sessions s ON s.id=g.session_id AND s.tenant_id=g.tenant_id
          JOIN session_aliases a ON a.session_id=s.id AND a.tenant_id=s.tenant_id AND a.source_kind='personal-companion'
          JOIN companion_settings c ON c.subject_id=a.source_id
          WHERE ${id}>? AND ${goal ? "(g.status IN ('complete','budget_exhausted') OR (g.status='paused' AND g.attention IS NOT NULL))" : "g.status='asked' AND g.asked_by_run IS NOT NULL"}
          AND s.lifecycle='open' AND NOT EXISTS(SELECT 1 FROM app_notifications n WHERE n.tenant_id=g.tenant_id
            AND n.user_id=s.owner_id AND n.source_key=${source})
          ORDER BY ${id} LIMIT 50`,
          [this.cursors[kind]]
        );
        this.cursors[kind] = rows.length === 50 ? String(rows.at(-1)!.candidate_id) : '';
        for (const row of rows) {
          try {
            await this.deliver(kind, row);
          } catch (error) {
            this.options.onError(error);
          }
        }
      }
      await this.deliverSystem();
      await this.options.push?.pump();
    } finally {
      this.running = false;
    }
  }
  private async migrateLegacyPause(accountId: string) {
    // Compare-and-swap preserves concurrent edits and the execution policy epoch.
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row] = await this.options.query(
        'SELECT revision,settings FROM companion_settings WHERE subject_id=?',
        [accountId]
      );
      const settings = row
        ? companionSettingsSchema.parse(json(row.settings))
        : defaultCompanionSettings();
      if (settings.notifications.paused) return;
      const revision = Number(row?.revision ?? 0);
      if (
        !Number.isSafeInteger(revision) ||
        revision < (row ? 1 : 0) ||
        revision >= Number.MAX_SAFE_INTEGER
      )
        throw new Error('companion_pause_migration_invalid_revision');
      settings.notifications.paused = true;
      const now = (this.options.now?.() ?? new Date()).toISOString();
      const saved = row
        ? await this.options.query(
            'UPDATE companion_settings SET settings=?,revision=revision+1,updated_at=? WHERE subject_id=? AND revision=? RETURNING revision',
            [JSON.stringify(settings), now, accountId, revision]
          )
        : await this.options.query(
            'INSERT INTO companion_settings(subject_id,revision,settings,updated_at) VALUES(?,1,?,?) ON CONFLICT(subject_id) DO NOTHING RETURNING revision',
            [accountId, JSON.stringify(settings), now]
          );
      if (saved.length) return;
    }
    throw new Error('companion_pause_migration_conflict');
  }
  private async syncSystem(batch: import('@keeco/contracts').CompanionNotificationBatch) {
    const receipt = await this.options.system!.sync(batch);
    if (batch.ownerId && receipt.legacyQuiet) await this.migrateLegacyPause(batch.ownerId);
    return receipt;
  }
  private async deliverSystem() {
    const host = this.options.system;
    if (!host) return;
    const actor = await host.actor();
    const now = this.options.now?.() ?? new Date();
    const [record] = actor
      ? await this.options.query('SELECT settings FROM companion_settings WHERE subject_id=?', [
          actor.ownerId
        ])
      : [];
    const settings = record ? companionSettingsSchema.parse(json(record.settings)) : null;
    const policy = {
      quiet: !actor || companionNotificationsQuiet(settings ?? defaultCompanionSettings(), now),
      paused: settings?.notifications.paused === true
    };
    if (!actor || !settings || !companionNotificationAllowed(settings, 'system', now)) {
      await this.syncSystem({ ownerId: actor?.ownerId ?? null, policy, notifications: [] });
      return;
    }
    const rows = await this.options.query(
      `SELECT n.*, d.status AS delivery_status,d.attempted_at
      FROM app_notifications n LEFT JOIN notification_system_delivery d ON d.notification_id=n.id
      WHERE n.tenant_id=? AND n.user_id=? AND n.read_at IS NULL AND n.source_key LIKE 'companion:%'
      ORDER BY CASE WHEN d.status='shown' THEN 1 ELSE 0 END,n.created_at DESC,n.id DESC LIMIT 32`,
      [actor.tenantId, actor.userId]
    );
    const batch: import('@keeco/contracts').CompanionNotificationBatch = {
      ownerId: actor.ownerId,
      policy,
      notifications: []
    };
    for (const row of rows) {
      const route =
        /^\/session\/([a-f0-9-]{36})\?(?:panel=goals|highlightItem=question%3A([a-f0-9-]{36}))$/.exec(
          String(row.action_route)
        );
      if (!route || !(await this.options.readable(actor, route[1]!))) continue;
      batch.notifications.push({
        id: String(row.id),
        sessionId: route[1]!,
        questionId: route[2] ?? null,
        announce:
          row.delivery_status !== 'shown' &&
          (!row.attempted_at || now.getTime() - Date.parse(String(row.attempted_at)) >= 300_000)
      });
    }
    const receipt = await this.syncSystem(batch).catch((error) => {
      this.options.onError(error);
      return {
        supported: false,
        shown: [],
        failed: batch.notifications.filter((item) => item.announce).map((item) => item.id)
      };
    });
    const allowed = new Set(batch.notifications.map((item) => item.id));
    const announced = new Set(
      batch.notifications.filter((item) => item.announce).map((item) => item.id)
    );
    const persistedShown = new Set(
      rows.filter((row) => row.delivery_status === 'shown').map((row) => String(row.id))
    );
    for (const status of ['failed', 'shown'] as const)
      for (const id of receipt[status]) {
        if (!allowed.has(id) || (status === 'failed' && !announced.has(id))) continue;
        // The host repeats shown receipts while a notification is visible.
        // A delayed first shown can still arrive during a failed delivery's retry interval.
        if (status === 'shown' && persistedShown.has(id)) continue;
        await this.options.query(
          `INSERT INTO notification_system_delivery(notification_id,status,attempted_at)
        VALUES(?,?,?) ON CONFLICT(notification_id) DO UPDATE SET status=CASE WHEN notification_system_delivery.status='shown' THEN 'shown' ELSE excluded.status END,
        attempted_at=CASE WHEN notification_system_delivery.status='shown'
          THEN notification_system_delivery.attempted_at ELSE excluded.attempted_at END`,
          [id, status, now.toISOString()]
        );
      }
  }
  private async policyMatches(stamp: unknown, row: Row): Promise<boolean> {
    const resolved = this.options.resolveLegacyPolicy
      ? await this.options.resolveLegacyPolicy(String(row.session_id), stamp)
      : stamp;
    if (!resolved || typeof resolved !== 'object') return false;
    if (this.options.ownership === 'local-owner')
      return (
        'ownerId' in resolved && !('accountId' in resolved) && resolved.ownerId === row.subject_id
      );
    return (
      'accountId' in resolved && !('ownerId' in resolved) && resolved.accountId === row.subject_id
    );
  }
  private async deliver(kind: 'goal' | 'question', row: Row) {
    const settings = companionSettingsSchema.parse(json(row.settings));
    if (
      !(['in-app', 'system'] as const).some((channel) =>
        companionNotificationAllowed(
          { notifications: settings.notifications },
          channel,
          this.options.now?.() ?? new Date()
        )
      )
    )
      return;
    const actor = { tenantId: String(row.tenant_id), userId: String(row.user_id) };
    const sessionId = String(row.session_id);
    if (!(await this.options.readable(actor, sessionId))) return;
    let title: string, level: string, body: string;
    let route = `/session/${encodeURIComponent(sessionId)}`;
    if (kind === 'goal') {
      const authorization = json<{
        principalId?: string;
        companionPolicy?: { accountId?: string; ownerId?: string };
      } | null>(row.authorization);
      if (
        authorization?.principalId !== actor.userId ||
        !(await this.policyMatches(authorization?.companionPolicy, row))
      )
        return;
      // The final wake can exhaust the quota before its execution settles.
      if (row.status === 'budget_exhausted') {
        const live = await this.options.query(
          "SELECT 1 FROM agent_runs WHERE tenant_id=? AND session_id=? AND status NOT IN ('succeeded','failed','canceled') LIMIT 1",
          [actor.tenantId, sessionId]
        );
        if (live.length) return;
        const pending = await this.options.query(
          "SELECT 1 FROM session_inputs WHERE tenant_id=? AND session_id=? AND kind IN ('advance','queue') AND status IN ('accepted','queued','attached','runtime_received','applied','blocked') LIMIT 1",
          [actor.tenantId, sessionId]
        );
        if (pending.length) return;
      }
      const attention = row.attention
        ? sessionGoalAttentionSchema.parse(json(row.attention))
        : null;
      if (row.status === 'paused' && !attention) return;
      // User marking completion is already acknowledged at the initiating control.
      if (
        row.status === 'complete' &&
        json<{ kind?: string } | null>(row.completion)?.kind !== 'agent_reported'
      )
        return;
      title =
        row.status === 'complete'
          ? 'KeeCo已报告完成'
          : row.status === 'budget_exhausted'
            ? '持续目标已达到预算限制'
            : attention?.kind === 'execution_failed'
              ? 'KeeCo执行失败'
              : 'KeeCo需要你处理';
      level =
        row.status === 'complete'
          ? 'success'
          : attention?.kind === 'execution_failed'
            ? 'error'
            : 'warning';
      body = snippet(String(row.objective));
      route += `?panel=goals`;
    } else {
      // Only a question raised by an authorized goal's actual run is proactive work.
      const [run] = await this.options.query(
        'SELECT input FROM agent_runs WHERE tenant_id=? AND session_id=? AND id=?',
        [actor.tenantId, sessionId, String(row.asked_by_run)]
      );
      const context = json<{ sessionContext?: { answeringInputSeq?: number } } | undefined>(
        run?.input
      )?.sessionContext;
      if (!context?.answeringInputSeq) return;
      const [input] = await this.options.query(
        'SELECT authority_ceiling FROM session_inputs WHERE tenant_id=? AND session_id=? AND input_seq=?',
        [actor.tenantId, sessionId, context.answeringInputSeq]
      );
      const ceiling = json<
        | {
            goalContinuation?: { goalId?: string };
            companionPolicy?: { accountId?: string; ownerId?: string };
          }
        | undefined
      >(input?.authority_ceiling);
      if (
        !ceiling?.goalContinuation?.goalId ||
        !(await this.policyMatches(ceiling.companionPolicy, row))
      )
        return;
      const [goal] = await this.options.query(
        'SELECT status,authorization FROM session_goals WHERE tenant_id=? AND session_id=? AND id=?',
        [actor.tenantId, sessionId, ceiling.goalContinuation.goalId]
      );
      const authorization = json<
        | { principalId?: string; companionPolicy?: { accountId?: string; ownerId?: string } }
        | undefined
      >(goal?.authorization);
      if (
        !goal ||
        ['stopped', 'complete'].includes(String(goal.status)) ||
        authorization?.principalId !== actor.userId ||
        !(await this.policyMatches(authorization.companionPolicy, row))
      )
        return;
      title = 'KeeCo正在等待你的答复';
      level = 'info';
      body = snippet(String(row.question));
      route += `?highlightItem=${encodeURIComponent('question:' + String(row.question_id))}`;
    }
    await this.options.notifications.create({
      ...actor,
      title,
      body,
      level,
      sourceKey: String(row.notification_source),
      actionLabel: kind === 'question' ? '回答问题' : '查看目标',
      actionRoute: route
    });
  }
}
