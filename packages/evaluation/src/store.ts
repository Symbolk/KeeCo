import type { Pool } from 'pg';
import {
  EvaluationError,
  evaluationDigest as digest,
  type EvaluationStore,
  type EvaluationPlan,
  type TrialRecord
} from './types.js';
export class MemoryEvaluationStore implements EvaluationStore {
  readonly plans = new Map<string, EvaluationPlan>();
  readonly trials = new Map<string, TrialRecord>();
  private environments = new Map<string, string>();
  async lockEnvironment(
    parentId: string,
    planDigest: string,
    taskDigest: string,
    environmentDigest: string
  ) {
    const key = parentId + planDigest + taskDigest;
    if (this.environments.has(key) && this.environments.get(key) !== environmentDigest)
      throw new EvaluationError('evaluation_environment_drift');
    this.environments.set(key, environmentDigest);
  }
  private deadlines = new Map<string, number>();
  async deadline(parentId: string, planDigest: string, maxWallTimeMs: number) {
    const key = parentId + planDigest;
    const value = this.deadlines.get(key) ?? Date.now() + maxWallTimeMs;
    this.deadlines.set(key, value);
    return value;
  }
  exposeDevelopment: EvaluationStore['exposeDevelopment'] = async (actor, tasks) => {
    for (const task of tasks) {
      const key = digest({ tenantId: actor.tenantId, userId: actor.userId, task });
      if (!this.finals.has(key)) this.finals.set(key, 'development');
    }
  };
  private calls = new Map<string, number>();
  private finals = new Map<string, string>();
  async plan(plan: EvaluationPlan) {
    const old = [...this.plans.values()].find((p) => p.digest === plan.digest);
    if (old) return structuredClone(old);
    this.plans.set(plan.id, structuredClone(plan));
    return structuredClone(plan);
  }
  async getPlan(id: string) {
    return structuredClone(this.plans.get(id));
  }
  async begin(record: TrialRecord, maxTrials: number) {
    const old = this.trials.get(record.key);
    if (old) return { fresh: false, record: structuredClone(old) };
    if (
      [...this.trials.values()].filter(
        (r) => r.parentId === record.parentId && r.planDigest === record.planDigest
      ).length >= maxTrials
    )
      throw new EvaluationError('evaluation_trial_budget_exhausted');
    this.trials.set(record.key, structuredClone(record));
    return { fresh: true, record };
  }
  async finish(record: TrialRecord) {
    this.trials.set(record.key, structuredClone(record));
  }
  async reserveCall(record: TrialRecord, limit: number) {
    const key = `${record.parentId}:${record.planDigest}`;
    const used = this.calls.get(key) ?? 0;
    if (used >= limit) throw new EvaluationError('evaluation_model_budget_exhausted');
    this.calls.set(key, used + 1);
  }
  claimFinal: EvaluationStore['claimFinal'] = async (
    actor,
    _lineageId,
    tasks,
    parentId,
    candidates
  ) => {
    const claim = digest({ parentId, candidates: [...candidates].sort() });
    const keys = tasks.map((task) =>
      digest({ tenantId: actor.tenantId, userId: actor.userId, task })
    );
    if (keys.some((key) => this.finals.has(key) && this.finals.get(key) !== claim))
      throw new EvaluationError('evaluation_final_already_exposed');
    keys.forEach((key) => this.finals.set(key, claim));
  };
}
export class PgEvaluationStore implements EvaluationStore {
  async lockEnvironment(
    parentId: string,
    planDigest: string,
    taskDigest: string,
    environmentDigest: string
  ) {
    const result = await this.pool.query<{ environment_digest: string }>(
      'INSERT INTO evaluation_environments(parent_id,plan_digest,task_digest,environment_digest) VALUES($1,$2,$3,$4) ON CONFLICT(parent_id,plan_digest,task_digest) DO UPDATE SET task_digest=EXCLUDED.task_digest RETURNING environment_digest',
      [parentId, planDigest, taskDigest, environmentDigest]
    );
    if (result.rows[0]!.environment_digest !== environmentDigest)
      throw new EvaluationError('evaluation_environment_drift');
  }
  constructor(private readonly pool: Pool) {}
  async plan(plan: EvaluationPlan) {
    const row = await this.pool.query<{ body: EvaluationPlan }>(
      'INSERT INTO evaluation_plans(id,digest,body) VALUES($1,$2,$3) ON CONFLICT(digest) DO UPDATE SET digest=EXCLUDED.digest RETURNING body',
      [plan.id, plan.digest, plan]
    );
    return row.rows[0]!.body;
  }
  async getPlan(id: string) {
    return (
      await this.pool.query<{ body: EvaluationPlan }>(
        'SELECT body FROM evaluation_plans WHERE id=$1',
        [id]
      )
    ).rows[0]?.body;
  }
  async begin(record: TrialRecord, limit: number) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `evaluation:${record.parentId}:${record.planDigest}`
      ]);
      const old = (
        await db.query<{ body: TrialRecord }>(
          'SELECT body FROM evaluation_trials WHERE request_key=$1',
          [record.key]
        )
      ).rows[0]?.body;
      if (old) {
        await db.query('COMMIT');
        return { fresh: false, record: old };
      }
      const used = (
        await db.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM evaluation_trials WHERE parent_id=$1 AND plan_digest=$2',
          [record.parentId, record.planDigest]
        )
      ).rows[0]!.count;
      if (used >= limit) throw new EvaluationError('evaluation_trial_budget_exhausted');
      await db.query(
        'INSERT INTO evaluation_trials(id,request_key,parent_id,plan_digest,body) VALUES($1,$2,$3,$4,$5)',
        [record.id, record.key, record.parentId, record.planDigest, record]
      );
      await db.query('COMMIT');
      return { fresh: true, record };
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  }
  async finish(record: TrialRecord) {
    await this.pool.query('UPDATE evaluation_trials SET body=$2 WHERE id=$1 AND request_key=$3', [
      record.id,
      record,
      record.key
    ]);
  }
  async deadline(parentId: string, planDigest: string, maxWallTimeMs: number) {
    const row = await this.pool.query<{ deadline: string }>(
      'INSERT INTO evaluation_budgets(parent_id,plan_digest,calls,deadline) VALUES($1,$2,0,$3) ON CONFLICT(parent_id,plan_digest) DO UPDATE SET deadline=COALESCE(evaluation_budgets.deadline,EXCLUDED.deadline) RETURNING deadline',
      [parentId, planDigest, new Date(Date.now() + maxWallTimeMs).toISOString()]
    );
    return new Date(row.rows[0]!.deadline).getTime();
  }
  exposeDevelopment: EvaluationStore['exposeDevelopment'] = async (
    actor,
    tasks,
    parentId,
    lineageId
  ) => {
    for (const task of tasks)
      await this.pool.query(
        'INSERT INTO evaluation_final_uses(content_key,claim,parent_id,lineage_id) VALUES($1,$2,$3,$4) ON CONFLICT(content_key) DO NOTHING',
        [
          digest({ tenantId: actor.tenantId, userId: actor.userId, task }),
          'development',
          parentId,
          lineageId
        ]
      );
  };
  async reserveCall(record: TrialRecord, limit: number) {
    const row = await this.pool.query(
      'INSERT INTO evaluation_budgets(parent_id,plan_digest,calls) VALUES($1,$2,1) ON CONFLICT(parent_id,plan_digest) DO UPDATE SET calls=evaluation_budgets.calls+1 WHERE evaluation_budgets.calls<$3 RETURNING calls',
      [record.parentId, record.planDigest, limit]
    );
    if (!row.rowCount) throw new EvaluationError('evaluation_model_budget_exhausted');
  }
  claimFinal: EvaluationStore['claimFinal'] = async (
    actor,
    lineageId,
    tasks,
    parentId,
    candidates
  ) => {
    const db = await this.pool.connect();
    const claim = digest({ parentId, candidates: [...candidates].sort() });
    try {
      await db.query('BEGIN');
      for (const task of [...tasks].sort()) {
        const key = digest({ tenantId: actor.tenantId, userId: actor.userId, task });
        const result = await db.query<{ claim: string }>(
          'INSERT INTO evaluation_final_uses(content_key,claim,parent_id,lineage_id) VALUES($1,$2,$3,$4) ON CONFLICT(content_key) DO UPDATE SET content_key=EXCLUDED.content_key RETURNING claim',
          [key, claim, parentId, lineageId]
        );
        if (result.rows[0]!.claim !== claim)
          throw new EvaluationError('evaluation_final_already_exposed');
      }
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  };
}
