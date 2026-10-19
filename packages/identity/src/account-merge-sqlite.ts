import { newEntityId } from '@keeco/ids';
import {
  ACCOUNT_MERGE_STEPS,
  AccountMergeError,
  type AccountMergeExecution,
  type AccountMergePlanView,
  type AccountMergePort,
  type AccountMergeProof,
  type AccountMergeResolution,
  type AccountMergeStep,
  type AccountMergeStatus
} from './account-merge.js';
import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';

/** Resolves a presented session token to its account — injected by assembly
 * (the account store's resolve); the merge store never re-derives identity. */
export type AccountMergeTokenResolver = (token: string) => Promise<{ accountId: string } | null>;

interface PlanRow extends Record<string, string | null> {
  id: string;
  source_account_id: string;
  target_account_id: string;
  status: string;
  note: string | null;
  proposed_at: string;
  confirmed_at: string | null;
  cancelled_at: string | null;
  completed_at: string | null;
}

const VIEW_COLUMNS =
  'id,source_account_id,target_account_id,status,note,proposed_at,confirmed_at,cancelled_at,completed_at';

/**
 * SQLite adapter of the account merge port. Plans change nothing until
 * confirmed; execution is receipt-per-step (each step's receipt is written in
 * the SAME batch as the step, so an interruption resumes from the first
 * missing receipt — forward recovery). All mutations run under
 * `coordinate('identity-merge')` with in-batch CAS guards for cross-process
 * races. Merging never combines permissions: the survivor keeps exactly its
 * own bindings (I15).
 */
export class SqliteAccountMergeStore implements AccountMergePort {
  private readonly now: () => Date;

  private constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly resolveToken: AccountMergeTokenResolver,
    options: { now?: () => Date }
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Applies the identity domain migrations (v1–v3), then returns the store. */
  static async open(
    db: SqliteOwnerDatabase,
    resolveToken: AccountMergeTokenResolver,
    options: { now?: () => Date } = {}
  ): Promise<SqliteAccountMergeStore> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteAccountMergeStore(db, resolveToken, options);
  }

  private async accountOf(proof: AccountMergeProof): Promise<string> {
    const resolved = await this.resolveToken(proof.token);
    if (!resolved) throw new AccountMergeError('MERGE_PROOF_REQUIRED', 401);
    return resolved.accountId;
  }

  private async readPlan(planId: string): Promise<PlanRow> {
    const row = (
      await this.db.query(`SELECT ${VIEW_COLUMNS} FROM identity_account_merge_plans WHERE id=?`, [
        planId
      ])
    ).rows[0];
    if (!row) throw new AccountMergeError('MERGE_PLAN_NOT_FOUND', 404);
    return row as PlanRow;
  }

  private async view(plan: PlanRow): Promise<AccountMergePlanView> {
    const rows = (
      await this.db.query(
        'SELECT step,at,detail FROM identity_account_merge_receipts WHERE plan_id=?',
        [plan.id]
      )
    ).rows;
    const byStep = new Map(rows.map((row) => [String(row['step']), row]));
    const receipts = ACCOUNT_MERGE_STEPS.flatMap((step) => {
      const row = byStep.get(step);
      return row
        ? [
            {
              step,
              at: String(row['at']),
              detail: JSON.parse(String(row['detail'] ?? '{}')) as Record<string, unknown>
            }
          ]
        : [];
    });
    return {
      planId: plan.id,
      sourceAccountId: plan.source_account_id,
      targetAccountId: plan.target_account_id,
      status: plan.status as AccountMergeStatus,
      note: plan.note,
      proposedAt: plan.proposed_at,
      confirmedAt: plan.confirmed_at,
      cancelledAt: plan.cancelled_at,
      completedAt: plan.completed_at,
      receipts
    };
  }

  private receiptStatement(
    planId: string,
    step: AccountMergeStep,
    now: string,
    detail: unknown
  ): SqliteOwnerStatement {
    return {
      sql: "INSERT INTO identity_account_merge_receipts(plan_id,step,status,at,detail) VALUES (?,?,'done',?,?)",
      params: [planId, step, now, JSON.stringify(detail ?? {})]
    };
  }

  private executingStatement(planId: string): SqliteOwnerStatement {
    return {
      sql: "UPDATE identity_account_merge_plans SET status='executing' WHERE id=? AND status IN ('confirmed','executing')",
      params: [planId],
      expectRows: 1
    };
  }

  async propose(input: {
    sourceProof: AccountMergeProof;
    targetProof: AccountMergeProof;
    note?: string;
  }): Promise<AccountMergePlanView> {
    const sourceAccountId = await this.accountOf(input.sourceProof);
    const targetAccountId = await this.accountOf(input.targetProof);
    if (sourceAccountId === targetAccountId) throw new AccountMergeError('MERGE_SAME_ACCOUNT');
    const planId = newEntityId();
    const now = this.now().toISOString();
    await this.db.coordinate('identity-merge', async () => {
      await this.db.transaction([
        {
          sql: "INSERT INTO identity_account_merge_plans(id,source_account_id,target_account_id,status,note,proposed_at) VALUES (?,?,?,'proposed',?,?)",
          params: [planId, sourceAccountId, targetAccountId, input.note ?? null, now]
        },
        {
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.merge.propose','account_merge_plan',?,'{}',?)",
          params: [targetAccountId, planId, now]
        }
      ]);
    });
    return this.view(await this.readPlan(planId));
  }

  async confirm(input: {
    planId: string;
    sourceProof: AccountMergeProof;
    targetProof: AccountMergeProof;
  }): Promise<AccountMergePlanView> {
    return this.db.coordinate('identity-merge', async () => {
      const plan = await this.readPlan(input.planId);
      if (plan.status !== 'proposed') throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      const sourceAccountId = await this.accountOf(input.sourceProof);
      const targetAccountId = await this.accountOf(input.targetProof);
      if (
        sourceAccountId !== plan.source_account_id ||
        targetAccountId !== plan.target_account_id
      ) {
        throw new AccountMergeError('MERGE_PROOF_MISMATCH');
      }
      const now = this.now().toISOString();
      await this.db.transaction([
        {
          sql: "UPDATE identity_account_merge_plans SET status='confirmed',confirmed_at=? WHERE id=? AND status='proposed'",
          params: [now, plan.id],
          expectRows: 1
        }
      ]);
      return this.view(await this.readPlan(plan.id));
    });
  }

  async cancel(input: { planId: string; proof: AccountMergeProof }): Promise<AccountMergePlanView> {
    return this.db.coordinate('identity-merge', async () => {
      const plan = await this.readPlan(input.planId);
      if (plan.status !== 'proposed' && plan.status !== 'confirmed') {
        // An execution already moved rows: cancellation is not a no-op here.
        // Recovery is the receipt log (forward), not a silent rollback.
        throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      }
      const accountId = await this.accountOf(input.proof);
      if (accountId !== plan.source_account_id && accountId !== plan.target_account_id) {
        throw new AccountMergeError('MERGE_PROOF_MISMATCH');
      }
      const now = this.now().toISOString();
      await this.db.transaction([
        {
          sql: "UPDATE identity_account_merge_plans SET status='cancelled',cancelled_at=? WHERE id=? AND status IN ('proposed','confirmed')",
          params: [now, plan.id],
          expectRows: 1
        }
      ]);
      return this.view(await this.readPlan(plan.id));
    });
  }

  async execute(input: { planId: string }): Promise<AccountMergeExecution> {
    return this.db.coordinate('identity-merge', async () => {
      const plan = await this.readPlan(input.planId);
      if (plan.status === 'proposed') throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      if (plan.status === 'cancelled') throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      const done = new Set(
        (
          await this.db.query('SELECT step FROM identity_account_merge_receipts WHERE plan_id=?', [
            plan.id
          ])
        ).rows.map((row) => String(row['step']))
      );
      const executed: AccountMergeStep[] = [];

      if (!done.has('history')) {
        // A source id may be merged exactly once, and only into a target that
        // is itself a live endpoint (no chained merges through history).
        const sourceHistory = (
          await this.db.query(
            'SELECT new_account_id FROM identity_account_id_history WHERE old_account_id=?',
            [plan.source_account_id]
          )
        ).rows[0];
        if (sourceHistory) throw new AccountMergeError('MERGE_HISTORY_CONFLICT', 409);
        const targetHistory = (
          await this.db.query(
            'SELECT new_account_id FROM identity_account_id_history WHERE old_account_id=?',
            [plan.target_account_id]
          )
        ).rows[0];
        if (targetHistory) throw new AccountMergeError('MERGE_HISTORY_CONFLICT', 409);
        const now = this.now().toISOString();
        await this.db.transaction([
          {
            sql: 'INSERT INTO identity_account_id_history(old_account_id,new_account_id,plan_id,merged_at) VALUES (?,?,?,?)',
            params: [plan.source_account_id, plan.target_account_id, plan.id, now]
          },
          this.executingStatement(plan.id),
          this.receiptStatement(plan.id, 'history', now, {
            sourceAccountId: plan.source_account_id,
            targetAccountId: plan.target_account_id
          })
        ]);
        done.add('history');
      }
      executed.push('history');

      if (!done.has('retire-source')) {
        const now = this.now().toISOString();
        await this.db.transaction([
          {
            // The replaced entry stops being an account; its rows stay for audit.
            sql: "UPDATE identity_accounts SET status='merged' WHERE id=? AND status='active'",
            params: [plan.source_account_id],
            expectRows: 1
          },
          {
            sql: "UPDATE identity_account_credentials SET password_hash='unusable:merged',updated_at=? WHERE account_id=?",
            params: [now, plan.source_account_id]
          },
          {
            sql: 'UPDATE identity_account_sessions SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL',
            params: [now, plan.source_account_id]
          },
          {
            // No old device eligibility survives into the survivor (I05).
            sql: 'UPDATE identity_device_credential_generations SET retired_at=COALESCE(retired_at,?) WHERE retired_at IS NULL AND device_id IN (SELECT id FROM identity_login_devices WHERE account_id=?)',
            params: [now, plan.source_account_id]
          },
          this.executingStatement(plan.id),
          this.receiptStatement(plan.id, 'retire-source', now, {
            sessionsRevoked: true,
            credentialsRetired: true
          })
        ]);
        done.add('retire-source');
      }
      executed.push('retire-source');

      if (!done.has('audit')) {
        const now = this.now().toISOString();
        await this.db.transaction([
          {
            sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.merge.complete','account',?,'{}',?)",
            params: [plan.target_account_id, plan.target_account_id, now]
          },
          {
            sql: "UPDATE identity_account_merge_plans SET status='completed',completed_at=? WHERE id=? AND status IN ('confirmed','executing')",
            params: [now, plan.id],
            expectRows: 1
          },
          this.receiptStatement(plan.id, 'audit', now, {
            planId: plan.id,
            sourceAccountId: plan.source_account_id,
            targetAccountId: plan.target_account_id
          })
        ]);
        done.add('audit');
      }
      executed.push('audit');

      const view = await this.view(await this.readPlan(plan.id));
      return { ...view, executed };
    });
  }

  async plan(planId: string): Promise<AccountMergePlanView | null> {
    const row = (
      await this.db.query(`SELECT ${VIEW_COLUMNS} FROM identity_account_merge_plans WHERE id=?`, [
        planId
      ])
    ).rows[0];
    return row ? this.view(row as PlanRow) : null;
  }

  async resolveAccountId(accountId: string): Promise<AccountMergeResolution | null> {
    let current = accountId;
    let mergedAt: string | null = null;
    for (let hop = 0; hop < 16; hop += 1) {
      const row = (
        await this.db.query(
          'SELECT new_account_id,merged_at FROM identity_account_id_history WHERE old_account_id=?',
          [current]
        )
      ).rows[0];
      if (!row) break;
      if (!mergedAt) mergedAt = String(row['merged_at']);
      current = String(row['new_account_id']);
    }
    if (current === accountId) return null;
    return { accountId: current, mergedAt: mergedAt! };
  }
}
