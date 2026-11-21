import type { Pool } from 'pg';
import {
  OptimizationError,
  optimizationDigest,
  type OptimizationActor,
  type OptimizationJob,
  type OptimizationStore
} from './types.js';
const scope = (actor: OptimizationActor) => [actor.tenantId, actor.userId, actor.sessionId];
const owned = (actor: OptimizationActor, job: OptimizationJob) =>
  scope(actor).every((v, i) => v === scope(job)[i]);
export const optimizationHoldoutDigest = (job: OptimizationJob) =>
  optimizationDigest(
    job.suite!.holdout.map(({ prompt, checks }) => optimizationDigest({ prompt, checks })).sort()
  );

export class MemoryOptimizationStore implements OptimizationStore {
  async recoverInterrupted(actor: OptimizationActor, id: string) {
    if (this.locks.has(id)) return;
    const job = this.jobs.get(id);
    if (job && owned(actor, job) && job.state === 'running') {
      job.state = job.cancelRequested ? 'cancelled' : 'failed';
      job.failure = 'optimization_interrupted_no_replay';
      if (job.activeStep?.kind === 'model' && !job.activeStep.outcomeUnknown) {
        job.usage.unknownCalls++;
        job.activeStep.outcomeUnknown = true;
      }
      job.version++;
    }
  }
  private readonly usedSuites = new Map<string, string>();
  async claimHoldout(job: OptimizationJob) {
    const key = `${job.tenantId}:${job.userId}:${optimizationHoldoutDigest(job)}`;
    if (this.usedSuites.has(key)) throw new OptimizationError('optimization_holdout_already_used');
    this.usedSuites.set(key, job.id);
  }
  readonly jobs = new Map<string, OptimizationJob>();
  private locks = new Map<string, Promise<unknown>>();
  async create(job: OptimizationJob) {
    const old = [...this.jobs.values()].find(
      (j) => owned(job, j) && j.origin.inputId === job.origin.inputId
    );
    if (old) return structuredClone(old);
    this.jobs.set(job.id, structuredClone(job));
    return structuredClone(job);
  }
  async get(actor: OptimizationActor, id: string) {
    const job = this.jobs.get(id);
    return job && owned(actor, job) ? structuredClone(job) : null;
  }
  async list(actor: OptimizationActor) {
    return structuredClone([...this.jobs.values()].filter((j) => owned(actor, j)));
  }
  async cancel(actor: OptimizationActor, id: string) {
    const job = this.jobs.get(id);
    if (!job || !owned(actor, job)) throw new OptimizationError('optimization_not_found');
    job.cancelRequested = true;
  }
  async locked<T>(
    actor: OptimizationActor,
    id: string,
    work: (job: OptimizationJob, save: () => Promise<void>) => Promise<T>
  ): Promise<T> {
    const pending = (this.locks.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const job = await this.get(actor, id);
        if (!job) throw new OptimizationError('optimization_not_found');
        return work(job, async () => {
          job.cancelRequested ||= this.jobs.get(id)!.cancelRequested;
          job.version++;
          this.jobs.set(id, structuredClone(job));
        });
      });
    this.locks.set(id, pending);
    try {
      return await pending;
    } finally {
      if (this.locks.get(id) === pending) this.locks.delete(id);
    }
  }
}
export class PgOptimizationStore implements OptimizationStore {
  constructor(private readonly pool: Pool) {}
  async recoverInterrupted(actor: OptimizationActor, id: string) {
    const db = await this.pool.connect();
    const key = `optimization:${scope(actor).join(':')}:${id}`;
    let held = false;
    try {
      held = (
        await db.query<{ locked: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked',
          [key]
        )
      ).rows[0]!.locked;
      if (!held) return;
      const job = await this.get(actor, id);
      if (job?.state !== 'running') return;
      job.state = job.cancelRequested ? 'cancelled' : 'failed';
      job.failure = 'optimization_interrupted_no_replay';
      job.version++;
      if (job.activeStep?.kind === 'model' && !job.activeStep.outcomeUnknown) {
        job.usage.unknownCalls++;
        job.activeStep.outcomeUnknown = true;
      }
      await db.query(
        'UPDATE session_optimizations SET body=$5,updated_at=now() WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 AND id=$4',
        [...scope(actor), id, JSON.stringify(job)]
      );
    } finally {
      try {
        if (held) await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
      } finally {
        db.release();
      }
    }
  }
  async claimHoldout(job: OptimizationJob) {
    const r = await this.pool.query(
      'INSERT INTO optimization_holdout_uses(tenant_id,owner_user_id,suite_digest,job_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [job.tenantId, job.userId, optimizationHoldoutDigest(job), job.id]
    );
    if (!r.rowCount) throw new OptimizationError('optimization_holdout_already_used');
  }
  async create(job: OptimizationJob) {
    const r = await this.pool.query<{ body: OptimizationJob }>(
      `INSERT INTO session_optimizations(id,tenant_id,owner_user_id,session_id,input_id,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,owner_user_id,session_id,input_id) DO UPDATE SET input_id=EXCLUDED.input_id RETURNING body`,
      [job.id, ...scope(job), job.origin.inputId, JSON.stringify(job)]
    );
    return r.rows[0]!.body;
  }
  async get(actor: OptimizationActor, id: string) {
    const r = await this.pool.query<{ body: OptimizationJob; cancel_requested: boolean }>(
      'SELECT body,cancel_requested FROM session_optimizations WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 AND id=$4',
      [...scope(actor), id]
    );
    const row = r.rows[0];
    return row ? { ...row.body, cancelRequested: row.cancel_requested } : null;
  }
  async list(actor: OptimizationActor) {
    const r = await this.pool.query<{ body: OptimizationJob; cancel_requested: boolean }>(
      'SELECT body,cancel_requested FROM session_optimizations WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 ORDER BY created_at,id',
      [...scope(actor)]
    );
    return r.rows.map((row) => ({ ...row.body, cancelRequested: row.cancel_requested }));
  }
  async cancel(actor: OptimizationActor, id: string) {
    const r = await this.pool.query(
      'UPDATE session_optimizations SET cancel_requested=true WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 AND id=$4',
      [...scope(actor), id]
    );
    if (!r.rowCount) throw new OptimizationError('optimization_not_found');
  }
  async locked<T>(
    actor: OptimizationActor,
    id: string,
    work: (job: OptimizationJob, save: () => Promise<void>) => Promise<T>
  ): Promise<T> {
    const db = await this.pool.connect();
    const key = `optimization:${scope(actor).join(':')}:${id}`;
    try {
      await db.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [key]);
      const job = await this.get(actor, id);
      if (!job) throw new OptimizationError('optimization_not_found');
      return await work(job, async () => {
        job.version++;
        const r = await db.query<{ cancel_requested: boolean }>(
          `UPDATE session_optimizations SET body=$5, updated_at=now() WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 AND id=$4 RETURNING cancel_requested`,
          [...scope(actor), id, JSON.stringify(job)]
        );
        job.cancelRequested ||= r.rows[0]!.cancel_requested;
      });
    } finally {
      try {
        await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
      } finally {
        db.release();
      }
    }
  }
}
