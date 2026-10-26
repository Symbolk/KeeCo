import type { RunStore, RunRecord, SqliteStoreDatabase } from '@keeco/agent-runtime';
import type { Agent } from '@keeco/harness/runtime/agent';
import {
  decisionRequestDigest,
  AGENT_COMPLETION_DECISION,
  AGENT_RECOVERY_DECISION,
  type HumanDecisionProvider,
  type DecisionPolicy
} from '@keeco/harness/portable';
import type { HumanDecisionView, HumanDecisionPreferences } from '@keeco/contracts';
import { sqliteRunCoordinateKey } from './run-ledger-sqlite.js';

const POINTS = [AGENT_COMPLETION_DECISION, AGENT_RECOVERY_DECISION];
const defaults: HumanDecisionPreferences = {
  completion: 'automatic',
  recovery: 'automatic',
  revision: 0
};
type Row = Record<string, unknown>;
export interface HumanDecisionActor {
  accountId: string;
  tenantId: string;
  userId: string;
}

/** Durable human inbox and response outbox. The session journal owns execution/application. */
export class HumanDecisions {
  readonly provider: HumanDecisionProvider;
  constructor(
    private readonly db: SqliteStoreDatabase,
    private readonly runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
    private readonly now = () => new Date()
  ) {
    this.provider = {
      id: 'keeco.human-decisions',
      version: '1',
      kind: 'human',
      evaluate: (input) => this.evaluate(input)
    };
  }

  async initialize(): Promise<void> {
    await this.db.transaction([
      {
        sql: `CREATE TABLE IF NOT EXISTS automatic_decision_history (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, account_id TEXT NOT NULL, point TEXT NOT NULL, choice TEXT, status TEXT NOT NULL, requested_at TEXT NOT NULL)`
      },
      {
        sql: `CREATE INDEX IF NOT EXISTS automatic_decision_session ON automatic_decision_history(session_id, account_id, requested_at)`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS account_decision_preferences (account_id TEXT PRIMARY KEY, completion TEXT NOT NULL, recovery TEXT NOT NULL, revision INTEGER NOT NULL)`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS human_decision_preferences (
        session_id TEXT PRIMARY KEY, completion TEXT NOT NULL, recovery TEXT NOT NULL, revision INTEGER NOT NULL)`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS human_decision_requests (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, runtime_session_id TEXT NOT NULL, session_id TEXT,
        account_id TEXT NOT NULL, point TEXT NOT NULL, digest TEXT NOT NULL, request_json TEXT NOT NULL,
        candidates TEXT NOT NULL, input_seq INTEGER NOT NULL, status TEXT NOT NULL,
        requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, choice TEXT, answered_at TEXT, answered_by TEXT)`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS human_decision_run ON human_decision_requests(run_id,status)'
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS human_decision_session ON human_decision_requests(session_id,requested_at)'
      }
    ]);
  }

  private async accountFor(tenantId: string, userId: string): Promise<string> {
    const rows = (
      await this.db.query(
        `SELECT DISTINCT a.id FROM identity_accounts a
      JOIN identity_users u ON u.id=? AND u.tenant_id=? AND u.status='active'
      WHERE a.status='active' AND (a.owner_user_id=u.id OR EXISTS
        (SELECT 1 FROM identity_account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'))`,
        [userId, tenantId]
      )
    ).rows;
    if (rows.length !== 1) throw new Error('decision_owner_unavailable');
    return String(rows[0]!.id);
  }

  private async activeRun(runId: string, accountId?: string): Promise<RunRecord> {
    const run = await this.runs.getRun(runId);
    if (
      !run ||
      !['running', 'pending'].includes(run.status) ||
      run.input.principal?.subject.kind !== 'user'
    )
      throw new Error('decision_run_unavailable');
    const owner = await this.accountFor(run.tenantId, run.input.principal.subject.id);
    if (accountId && owner !== accountId) throw new Error('decision_not_found');
    if (run.input.sessionContext && !(await this.runs.revalidateSessionRun?.(runId))?.ok)
      throw new Error('decision_authorization_revoked');
    return run;
  }

  async authorizeSession(
    sessionId: string,
    actor: HumanDecisionActor,
    ownerOnly = false
  ): Promise<void> {
    if ((await this.accountFor(actor.tenantId, actor.userId)) !== actor.accountId)
      throw new Error('decision_not_found');
    const row = (
      await this.db.query(
        `SELECT s.id FROM sessions s WHERE s.id=? AND s.tenant_id=? AND s.lifecycle='open'
      AND ((s.owner_type='human' AND s.owner_id=?) OR (?=0 AND EXISTS (SELECT 1 FROM session_memberships m
        WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human' AND m.principal_id=? AND m.status='active')))`,
        [sessionId, actor.tenantId, actor.userId, ownerOnly ? 1 : 0, actor.userId]
      )
    ).rows[0];
    if (!row) throw new Error('decision_not_found');
  }

  async preferences(sessionId: string): Promise<HumanDecisionPreferences> {
    const row = (
      await this.db.query('SELECT * FROM human_decision_preferences WHERE session_id=?', [
        sessionId
      ])
    ).rows[0];
    const session = (
      await this.db.query(
        "SELECT tenant_id, owner_id FROM sessions WHERE id=? AND owner_type='human'",
        [sessionId]
      )
    ).rows[0];
    if (session) {
      const accountId = await this.accountFor(String(session.tenant_id), String(session.owner_id));
      const saved = (
        await this.db.query(
          'SELECT account_id FROM account_decision_preferences WHERE account_id=?',
          [accountId]
        )
      ).rows[0];
      // An explicit account setting governs future tasks in existing sessions too.
      // Historical per-session rows remain intact; already sealed runs keep their binding.
      if (saved || !row) return this.accountPreferences(accountId);
    }
    return row
      ? {
          completion: row.completion as 'human' | 'automatic',
          recovery: row.recovery as 'human' | 'automatic',
          revision: Number(row.revision)
        }
      : { ...defaults };
  }

  async accountPreferences(accountId: string): Promise<HumanDecisionPreferences> {
    const row = (
      await this.db.query('SELECT * FROM account_decision_preferences WHERE account_id=?', [
        accountId
      ])
    ).rows[0];
    return row
      ? {
          completion: row.completion as 'automatic' | 'human',
          recovery: row.recovery as 'automatic' | 'human',
          revision: Number(row.revision)
        }
      : { ...defaults };
  }

  async readAccountPreferences(actor: HumanDecisionActor): Promise<HumanDecisionPreferences> {
    if ((await this.accountFor(actor.tenantId, actor.userId)) !== actor.accountId)
      throw new Error('decision_not_found');
    return this.accountPreferences(actor.accountId);
  }

  async setAccountPreferences(
    actor: HumanDecisionActor,
    input: HumanDecisionPreferences
  ): Promise<HumanDecisionPreferences> {
    return this.db.coordinate(`account-decision-preferences:${actor.accountId}`, async () => {
      const current = await this.readAccountPreferences(actor);
      if (current.revision !== input.revision) throw new Error('decision_revision_conflict');
      if (
        ![input.completion, input.recovery].every(
          (mode) => mode === 'automatic' || mode === 'human'
        )
      )
        throw new Error('decision_invalid_policy');
      const next = { ...input, revision: current.revision + 1 };
      await this.db.query(
        'INSERT INTO account_decision_preferences VALUES (?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET completion=excluded.completion,recovery=excluded.recovery,revision=excluded.revision',
        [actor.accountId, next.completion, next.recovery, next.revision]
      );
      return next;
    });
  }

  async setPreferences(
    sessionId: string,
    actor: HumanDecisionActor,
    input: HumanDecisionPreferences
  ): Promise<HumanDecisionPreferences> {
    return this.db.coordinate(`account-decision-preferences:${actor.accountId}`, async () => {
      await this.authorizeSession(sessionId, actor, true);
      if (
        (
          await this.db.query(
            'SELECT account_id FROM account_decision_preferences WHERE account_id=?',
            [actor.accountId]
          )
        ).rows.length
      ) {
        throw new Error('decision_account_policy_active');
      }
      const current = await this.preferences(sessionId);
      if (current.revision !== input.revision) throw new Error('decision_revision_conflict');
      if (
        ![input.completion, input.recovery].every(
          (mode) => mode === 'human' || mode === 'automatic'
        )
      )
        throw new Error('decision_invalid_policy');
      await this.db.query(
        `INSERT INTO human_decision_preferences VALUES (?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET completion=excluded.completion,recovery=excluded.recovery,revision=excluded.revision`,
        [sessionId, input.completion, input.recovery, current.revision + 1]
      );
      return { ...input, revision: current.revision + 1 };
    });
  }

  async setup(agent: Agent, runId: string): Promise<void> {
    const candidate = await this.runs.getRun(runId);
    if (!candidate?.input.sessionContext || candidate.input.principal?.subject.kind !== 'user')
      return;
    const run = await this.activeRun(runId);
    const sessionId = run.input.sessionContext?.sessionId;
    if (!sessionId) return;
    const preferences = await this.preferences(sessionId);
    const policies: Record<string, DecisionPolicy> = {};
    for (const [point, mode] of [
      [AGENT_COMPLETION_DECISION, preferences.completion],
      [AGENT_RECOVERY_DECISION, preferences.recovery]
    ])
      if (mode === 'human')
        policies[point!] = {
          version: `human-${preferences.revision}`,
          provider: { id: this.provider.id, version: this.provider.version },
          mode: 'enforce',
          timeoutMs: 5000,
          maxContinuations: 10
        };
    agent.ctx.get('decision')?.configureSession(agent.session, policies);
  }

  private async inputSeq(runId: string): Promise<number> {
    return Number(
      (
        await this.db.query(
          'SELECT COALESCE(MAX(input_seq),0) AS seq FROM agent_run_inputs WHERE run_id=?',
          [runId]
        )
      ).rows[0]?.seq ?? 0
    );
  }

  private async evaluate(
    input: Parameters<HumanDecisionProvider['evaluate']>[0]
  ): ReturnType<HumanDecisionProvider['evaluate']> {
    input.signal.throwIfAborted();
    const mapping = (
      await this.db.query('SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?', [
        input.sessionId
      ])
    ).rows[0];
    if (!mapping || !POINTS.includes(input.request.point))
      throw new Error('decision_run_unavailable');
    const runId = String(mapping.run_id);
    return this.db.coordinate(sqliteRunCoordinateKey(runId), async () => {
      const run = await this.activeRun(runId);
      const accountId = await this.accountFor(run.tenantId, run.input.principal!.subject.id);
      const digest = decisionRequestDigest(input.request, input.binding);
      let row = (
        await this.db.query('SELECT * FROM human_decision_requests WHERE id=?', [input.decisionId])
      ).rows[0];
      if (!row) {
        const now = this.now();
        input.signal.throwIfAborted();
        await this.db.query(
          `INSERT INTO human_decision_requests
          (id,run_id,runtime_session_id,session_id,account_id,point,digest,request_json,candidates,input_seq,status,requested_at,expires_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,
          [
            input.decisionId,
            runId,
            input.sessionId,
            run.input.sessionContext?.sessionId ?? null,
            accountId,
            input.request.point,
            digest,
            JSON.stringify(input.request),
            JSON.stringify(input.request.candidates),
            await this.inputSeq(runId),
            now.toISOString(),
            new Date(now.getTime() + 86400_000).toISOString()
          ]
        );
        row = (
          await this.db.query('SELECT * FROM human_decision_requests WHERE id=?', [
            input.decisionId
          ])
        ).rows[0]!;
      }
      if (
        row.digest !== digest ||
        row.account_id !== accountId ||
        row.runtime_session_id !== input.sessionId
      )
        throw new Error('decision_request_conflict');
      if (Number(row.input_seq) !== (await this.inputSeq(runId)) || row.status === 'cancelled')
        return {
          status: 'pending',
          reason: 'decision_input_changed',
          expiresAt: this.now().toISOString()
        };
      if (row.status === 'answered' || row.status === 'consumed')
        return {
          status: 'resolved',
          choice: String(row.choice),
          respondent: { accountId: String(row.answered_by), answeredAt: String(row.answered_at) }
        };
      // The core converts an elapsed pending deadline into an expired outcome.
      return { status: 'pending', reason: 'human_review', expiresAt: String(row.expires_at) };
    });
  }

  async list(sessionId: string, actor: HumanDecisionActor): Promise<HumanDecisionView[]> {
    await this.authorizeSession(sessionId, actor);
    await this.expire();
    const rows = (
      await this.db.query(
        'SELECT * FROM human_decision_requests WHERE session_id=? AND account_id=? ORDER BY requested_at DESC LIMIT 50',
        [sessionId, actor.accountId]
      )
    ).rows;
    return rows.map((row) => this.view(row));
  }

  private view(row: Row): HumanDecisionView {
    const request = JSON.parse(String(row.request_json)) as {
      state?: {
        facts?: {
          evidence?: {
            type: string;
            data?: {
              message?: { content?: { type: string; text?: string }[] };
              error?: { message?: string };
            };
          }[];
          failure?: { message?: string };
        };
      };
    };
    const facts = request.state?.facts;
    const context =
      facts?.failure?.message ??
      facts?.evidence
        ?.filter((event) => event.type !== 'user/message')
        .slice(-3)
        .flatMap(
          (event) =>
            event.data?.message?.content
              ?.filter((block) => block.type === 'text')
              .map((block) => block.text ?? '') ?? []
        )
        .join('\n') ??
      '';
    return {
      id: String(row.id),
      runId: String(row.run_id),
      point: row.point as HumanDecisionView['point'],
      digest: String(row.digest),
      candidates: JSON.parse(String(row.candidates)) as string[],
      status: row.status as HumanDecisionView['status'],
      requestedAt: String(row.requested_at),
      expiresAt: String(row.expires_at),
      choice: row.choice === null ? null : String(row.choice),
      answeredAt: row.answered_at === null ? null : String(row.answered_at),
      answeredBy: row.answered_by === null ? null : String(row.answered_by),
      context:
        context.length > 4000
          ? `${context.slice(0, 4000)}\n（摘要已截断，请查看会话中的完整结果）`
          : context
    };
  }

  async answer(
    sessionId: string,
    id: string,
    actor: HumanDecisionActor,
    input: { digest: string; choice: string }
  ): Promise<{ runId: string; duplicate: boolean }> {
    await this.authorizeSession(sessionId, actor);
    const found = (
      await this.db.query(
        'SELECT run_id FROM human_decision_requests WHERE id=? AND session_id=? AND account_id=?',
        [id, sessionId, actor.accountId]
      )
    ).rows[0];
    if (!found) throw new Error('decision_not_found');
    const runId = String(found.run_id);
    return this.db.coordinate(sqliteRunCoordinateKey(runId), async () => {
      const row = (await this.db.query('SELECT * FROM human_decision_requests WHERE id=?', [id]))
        .rows[0]!;
      if (
        row.digest !== input.digest ||
        !(JSON.parse(String(row.candidates)) as string[]).includes(input.choice)
      )
        throw new Error('decision_request_conflict');
      if (['answered', 'consumed'].includes(String(row.status))) {
        if (row.choice === input.choice && row.answered_by === actor.accountId)
          return { runId, duplicate: true };
        throw new Error('decision_answer_conflict');
      }
      await this.activeRun(runId, actor.accountId);
      if (row.status !== 'pending' || String(row.expires_at) <= this.now().toISOString())
        throw new Error('decision_expired');
      if (Number(row.input_seq) !== (await this.inputSeq(runId)))
        throw new Error('decision_input_changed');
      const updated = await this.db.query(
        `UPDATE human_decision_requests SET status='answered',choice=?,answered_by=?,answered_at=?
        WHERE id=? AND status='pending' AND expires_at>? AND input_seq=(SELECT COALESCE(MAX(input_seq),0) FROM agent_run_inputs WHERE run_id=human_decision_requests.run_id)
        AND EXISTS (SELECT 1 FROM identity_accounts WHERE id=? AND status='active')
        AND EXISTS (SELECT 1 FROM agent_runs r JOIN sessions s ON s.id=r.session_id WHERE r.id=human_decision_requests.run_id
          AND r.status='running' AND s.lifecycle='open' AND s.stop_epoch=r.session_stop_epoch)`,
        [
          input.choice,
          actor.accountId,
          this.now().toISOString(),
          id,
          this.now().toISOString(),
          actor.accountId
        ]
      );
      if (updated.changes !== 1) throw new Error('decision_revision_conflict');
      return { runId, duplicate: false };
    });
  }

  async automaticHistory(
    sessionId: string,
    actor: HumanDecisionActor
  ): Promise<import('@keeco/contracts').AutomaticDecisionView[]> {
    await this.authorizeSession(sessionId, actor);
    const rows = (
      await this.db.query(
        'SELECT * FROM automatic_decision_history WHERE session_id=? AND account_id=? ORDER BY requested_at DESC LIMIT 50',
        [sessionId, actor.accountId]
      )
    ).rows;
    return rows.map((row) => ({
      id: String(row.id),
      point: String(row.point),
      choice: row.choice === null ? null : String(row.choice),
      status: String(row.status),
      requestedAt: String(row.requested_at)
    }));
  }

  async sync(agent: Agent): Promise<void> {
    const automatic = (agent.ctx.get('decision')?.records(agent.session) ?? []).filter(
      (record) => record.providerKind !== 'human' && record.outcome
    );
    if (automatic.length) {
      const mapping = (
        await this.db.query(
          'SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?',
          [agent.session.id]
        )
      ).rows[0];
      const run = mapping ? await this.runs.getRun(String(mapping.run_id)) : null;
      if (run?.input.sessionContext && run.input.principal?.subject.kind === 'user') {
        const accountId = await this.accountFor(run.tenantId, run.input.principal.subject.id);
        await this.db.transaction(
          automatic.map((record) => ({
            sql: 'INSERT INTO automatic_decision_history VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET choice=excluded.choice,status=excluded.status',
            params: [
              record.id,
              run.input.sessionContext!.sessionId,
              accountId,
              record.request.point,
              record.applied?.choice ??
                (record.outcome?.status === 'resolved' ? record.outcome.choice : null),
              record.applied ? 'applied' : record.outcome!.status,
              record.requestedAt
            ]
          }))
        );
      }
    }
    for (const record of agent.ctx.get('decision')?.records(agent.session) ?? [])
      if (record.providerKind === 'human') {
        if (record.applied)
          await this.db.query(
            "UPDATE human_decision_requests SET status='consumed' WHERE id=? AND status='answered'",
            [record.id]
          );
      }
  }
  async waiting(runId: string): Promise<boolean> {
    await this.expire();
    return !!(
      await this.db.query(
        "SELECT id FROM human_decision_requests WHERE run_id=? AND status='pending' LIMIT 1",
        [runId]
      )
    ).rows[0];
  }
  async expire(): Promise<void> {
    await this.db.query(
      "UPDATE human_decision_requests SET status='expired' WHERE status='pending' AND expires_at<=?",
      [this.now().toISOString()]
    );
    await this.db.query(
      "UPDATE human_decision_requests SET status='cancelled' WHERE status IN ('pending','answered') AND run_id IN (SELECT id FROM agent_runs WHERE status NOT IN ('pending','running'))"
    );
    await this.db.query(
      "UPDATE human_decision_requests SET status='cancelled' WHERE status IN ('pending','answered') AND input_seq<>(SELECT COALESCE(MAX(i.input_seq),0) FROM agent_run_inputs i WHERE i.run_id=human_decision_requests.run_id)"
    );
  }
  async readyRunIds(): Promise<string[]> {
    await this.expire();
    return (
      await this.db.query(
        "SELECT DISTINCT h.run_id FROM human_decision_requests h JOIN agent_runs r ON r.id=h.run_id WHERE h.status IN ('answered','expired','cancelled') AND r.status='running' LIMIT 100"
      )
    ).rows.map((row) => String(row.run_id));
  }
}

// Keep the existing local composition API; both hosts share the inbox and policy logic.
export { HumanDecisions as SqliteHumanDecisions };
