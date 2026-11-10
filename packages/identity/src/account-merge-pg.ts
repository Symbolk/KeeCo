/**
 * PostgreSQL twin of `SqliteAccountMergeStore` (0280 DDL, A01-owned). Same
 * judgment table, error codes, state machine, receipt vocabulary and audit
 * action names, character for character; the ONLY divergence is the
 * concurrency primitive (SQLite `coordinate('identity-merge')` ⇒ PG row locks
 * + CAS), per the A01 ruling for G5.
 *
 * Forward recovery is preserved step by step: every step runs in its own
 * transaction that carries the receipt in the SAME transaction as the step's
 * effects, so an interrupted execution resumes from the first missing receipt
 * instead of repeating a side effect.
 */

import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient } from 'pg';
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
import type { AccountMergeTokenResolver } from './account-merge-sqlite.js';

interface PlanRow {
  id: string;
  source_account_id: string;
  target_account_id: string;
  status: string;
  note: string | null;
  proposed_at: Date;
  confirmed_at: Date | null;
  cancelled_at: Date | null;
  completed_at: Date | null;
}

const VIEW_COLUMNS =
  'id,source_account_id,target_account_id,status,note,proposed_at,confirmed_at,cancelled_at,completed_at';

const iso = (value: Date | string | null): string | null =>
  value === null ? null : typeof value === 'string' ? value : value.toISOString();

/** jsonb arrives as an object or (older drivers/settings) as a string. */
const recordOf = (value: unknown): Record<string, unknown> => {
  if (value === null || value === undefined) return {};
  return typeof value === 'string'
    ? (JSON.parse(value) as Record<string, unknown>)
    : (value as Record<string, unknown>);
};

export class PgAccountMergeStore implements AccountMergePort {
  private readonly now: () => Date;

  constructor(
    private readonly pool: Pool,
    private readonly resolveToken: AccountMergeTokenResolver,
    options: { now?: () => Date } = {}
  ) {
    this.now = options.now ?? (() => new Date());
  }

  private async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async accountOf(proof: AccountMergeProof): Promise<string> {
    const resolved = await this.resolveToken(proof.token);
    if (!resolved) throw new AccountMergeError('MERGE_PROOF_REQUIRED', 401);
    return resolved.accountId;
  }

  private async readPlan(
    client: PoolClient | Pool = this.pool,
    planId: string,
    lock = false
  ): Promise<PlanRow> {
    const result = await client.query(
      `SELECT ${VIEW_COLUMNS} FROM identity_account_merge_plans WHERE id=$1${lock ? ' FOR UPDATE' : ''}`,
      [planId]
    );
    const row = result.rows[0] as PlanRow | undefined;
    if (!row) throw new AccountMergeError('MERGE_PLAN_NOT_FOUND', 404);
    return row;
  }

  private async view(
    plan: PlanRow,
    client: PoolClient | Pool = this.pool
  ): Promise<AccountMergePlanView> {
    const result = await client.query(
      'SELECT step,at,detail FROM identity_account_merge_receipts WHERE plan_id=$1',
      [plan.id]
    );
    const byStep = new Map(result.rows.map((row) => [String(row['step']), row]));
    const receipts = ACCOUNT_MERGE_STEPS.flatMap((step) => {
      const row = byStep.get(step);
      return row
        ? [
            {
              step,
              at: iso(row['at'] as Date) as string,
              detail: recordOf(row['detail'])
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
      proposedAt: iso(plan.proposed_at) as string,
      confirmedAt: iso(plan.confirmed_at),
      cancelledAt: iso(plan.cancelled_at),
      completedAt: iso(plan.completed_at),
      receipts
    };
  }

  private receiptStatement(planId: string, step: AccountMergeStep, now: string, detail: unknown) {
    return {
      text: "INSERT INTO identity_account_merge_receipts(plan_id,step,status,at,detail) VALUES ($1,$2,'done',$3,$4::jsonb)",
      values: [planId, step, now, JSON.stringify(detail ?? {})]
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
    await this.tx(async (client) => {
      await client.query(
        "INSERT INTO identity_account_merge_plans(id,source_account_id,target_account_id,status,note,proposed_at) VALUES ($1,$2,$3,'proposed',$4,$5)",
        [planId, sourceAccountId, targetAccountId, input.note ?? null, now]
      );
      await client.query(
        "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',$1,'account.merge.propose','account_merge_plan',$2,'{}',$3)",
        [targetAccountId, planId, now]
      );
    });
    return this.view(await this.readPlan(this.pool, planId));
  }

  async confirm(input: {
    planId: string;
    sourceProof: AccountMergeProof;
    targetProof: AccountMergeProof;
  }): Promise<AccountMergePlanView> {
    return this.tx(async (client) => {
      const plan = await this.readPlan(client, input.planId, true);
      if (plan.status !== 'proposed') throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      // Same precedence as the SQLite twin: plan state first, then proofs.
      const sourceAccountId = await this.accountOf(input.sourceProof);
      const targetAccountId = await this.accountOf(input.targetProof);
      if (
        sourceAccountId !== plan.source_account_id ||
        targetAccountId !== plan.target_account_id
      ) {
        throw new AccountMergeError('MERGE_PROOF_MISMATCH');
      }
      const now = this.now().toISOString();
      const updated = await client.query(
        "UPDATE identity_account_merge_plans SET status='confirmed',confirmed_at=$1 WHERE id=$2 AND status='proposed'",
        [now, plan.id]
      );
      if ((updated.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      return this.view(await this.readPlan(client, plan.id), client);
    });
  }

  async cancel(input: { planId: string; proof: AccountMergeProof }): Promise<AccountMergePlanView> {
    return this.tx(async (client) => {
      const plan = await this.readPlan(client, input.planId, true);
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
      const updated = await client.query(
        "UPDATE identity_account_merge_plans SET status='cancelled',cancelled_at=$1 WHERE id=$2 AND status IN ('proposed','confirmed')",
        [now, plan.id]
      );
      if ((updated.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      return this.view(await this.readPlan(client, plan.id), client);
    });
  }

  async execute(input: { planId: string }): Promise<AccountMergeExecution> {
    // Same `executed` semantics as the SQLite twin: every step present after
    // execution (pre-existing receipts included), not only newly written ones.
    const executed: AccountMergeStep[] = [];
    for (const step of ACCOUNT_MERGE_STEPS) {
      await this.runStep(input.planId, step);
      executed.push(step);
    }
    const plan = await this.readPlan(this.pool, input.planId);
    return { ...(await this.view(plan)), executed };
  }

  /**
   * One receipted step in one transaction under the plan's row lock. A step
   * whose receipt already exists is skipped (forward recovery); a cancelled
   * plan refuses exactly like the SQLite CAS (`expectRows: 1`).
   */
  private async runStep(planId: string, step: AccountMergeStep): Promise<void> {
    return this.tx(async (client) => {
      const plan = await this.readPlan(client, planId, true);
      if (plan.status === 'proposed' || plan.status === 'cancelled') {
        throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      }
      const existing = await client.query(
        'SELECT 1 AS ok FROM identity_account_merge_receipts WHERE plan_id=$1 AND step=$2',
        [planId, step]
      );
      if (existing.rows.length > 0) return;
      const now = this.now().toISOString();
      const executing = {
        text: "UPDATE identity_account_merge_plans SET status='executing' WHERE id=$1 AND status IN ('confirmed','executing')",
        values: [planId]
      };

      if (step === 'history') {
        // A source id may be merged exactly once, and only into a target that
        // is itself a live endpoint (no chained merges through history).
        const sourceHistory = await client.query(
          'SELECT new_account_id FROM identity_account_id_history WHERE old_account_id=$1',
          [plan.source_account_id]
        );
        if (sourceHistory.rows.length > 0)
          throw new AccountMergeError('MERGE_HISTORY_CONFLICT', 409);
        const targetHistory = await client.query(
          'SELECT new_account_id FROM identity_account_id_history WHERE old_account_id=$1',
          [plan.target_account_id]
        );
        if (targetHistory.rows.length > 0)
          throw new AccountMergeError('MERGE_HISTORY_CONFLICT', 409);
        await client.query(
          'INSERT INTO identity_account_id_history(old_account_id,new_account_id,plan_id,merged_at) VALUES ($1,$2,$3,$4)',
          [plan.source_account_id, plan.target_account_id, plan.id, now]
        );
        const moved = await client.query(executing.text, executing.values);
        if ((moved.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
        const receipt = this.receiptStatement(plan.id, 'history', now, {
          sourceAccountId: plan.source_account_id,
          targetAccountId: plan.target_account_id
        });
        await client.query(receipt.text, receipt.values);
        return;
      }

      if (step === 'retire-source') {
        // The replaced entry stops being an account; its rows stay for audit.
        const retired = await client.query(
          "UPDATE identity_accounts SET status='merged' WHERE id=$1 AND status='active'",
          [plan.source_account_id]
        );
        if ((retired.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
        await client.query(
          "UPDATE identity_account_credentials SET password_hash='unusable:merged',updated_at=$1 WHERE account_id=$2",
          [now, plan.source_account_id]
        );
        await client.query(
          'UPDATE identity_account_sessions SET revoked_at=$1 WHERE account_id=$2 AND revoked_at IS NULL',
          [now, plan.source_account_id]
        );
        // No old device eligibility survives into the survivor (I05).
        await client.query(
          'UPDATE identity_device_credential_generations SET retired_at=COALESCE(retired_at,$1) WHERE retired_at IS NULL AND device_id IN (SELECT id FROM identity_login_devices WHERE account_id=$2)',
          [now, plan.source_account_id]
        );
        const moved = await client.query(executing.text, executing.values);
        if ((moved.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
        const receipt = this.receiptStatement(plan.id, 'retire-source', now, {
          sessionsRevoked: true,
          credentialsRetired: true
        });
        await client.query(receipt.text, receipt.values);
        return;
      }

      // audit (final step: completion + audit row + receipt, one transaction).
      await client.query(
        "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',$1,'account.merge.complete','account',$1,'{}',$2)",
        [plan.target_account_id, now]
      );
      const completed = await client.query(
        "UPDATE identity_account_merge_plans SET status='completed',completed_at=$1 WHERE id=$2 AND status IN ('confirmed','executing')",
        [now, plan.id]
      );
      if ((completed.rowCount ?? 0) !== 1) throw new AccountMergeError('MERGE_INVALID_STATE', 409);
      const receipt = this.receiptStatement(plan.id, 'audit', now, {
        planId: plan.id,
        sourceAccountId: plan.source_account_id,
        targetAccountId: plan.target_account_id
      });
      await client.query(receipt.text, receipt.values);
    });
  }

  async plan(planId: string): Promise<AccountMergePlanView | null> {
    const result = await this.pool.query(
      `SELECT ${VIEW_COLUMNS} FROM identity_account_merge_plans WHERE id=$1`,
      [planId]
    );
    const row = result.rows[0] as PlanRow | undefined;
    return row ? this.view(row) : null;
  }

  async resolveAccountId(accountId: string): Promise<AccountMergeResolution | null> {
    let current = accountId;
    let mergedAt: string | null = null;
    for (let hop = 0; hop < 16; hop += 1) {
      const result = await this.pool.query(
        'SELECT new_account_id,merged_at FROM identity_account_id_history WHERE old_account_id=$1',
        [current]
      );
      const row = result.rows[0];
      if (!row) break;
      if (!mergedAt) mergedAt = iso(row['merged_at'] as Date) as string;
      current = String(row['new_account_id']);
    }
    if (current === accountId) return null;
    return { accountId: current, mergedAt: mergedAt! };
  }
}
