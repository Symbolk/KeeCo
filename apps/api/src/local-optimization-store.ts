import type { SqliteDatabase } from '@keeco/storage';
import {
  OptimizationError,
  optimizationHoldoutDigest,
  type OptimizationActor,
  type OptimizationJob,
  type OptimizationStore
} from '@keeco/optimization-runtime';
const scope = (a: OptimizationActor) => [a.tenantId, a.userId, a.sessionId];
const active = new WeakMap<SqliteDatabase, Map<string, number>>();
/** Same exclusive SQLite owner and checkpoint discipline as Creator; no external IO in transactions. */
export class SqliteOptimizationStore implements OptimizationStore {
  static async open(db: SqliteDatabase) {
    await db.migrate('session-optimizations', 1, [
      {
        script: true,
        sql: `CREATE TABLE session_optimizations(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,session_id TEXT NOT NULL,input_id TEXT NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),cancel_requested INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,UNIQUE(tenant_id,owner_user_id,session_id,input_id));
      CREATE TABLE optimization_holdout_uses(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,suite_digest TEXT NOT NULL,job_id TEXT NOT NULL,PRIMARY KEY(tenant_id,owner_user_id,suite_digest));`
      }
    ]);
    return new SqliteOptimizationStore(db);
  }
  constructor(private readonly db: SqliteDatabase) {}
  async create(job: OptimizationJob) {
    const r = await this.db.transaction([
      {
        sql: 'INSERT INTO session_optimizations VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,owner_user_id,session_id,input_id) DO NOTHING',
        params: [
          job.id,
          ...scope(job),
          job.origin.inputId,
          JSON.stringify(job),
          job.cancelRequested ? 1 : 0,
          job.createdAt
        ]
      },
      {
        sql: 'SELECT body,cancel_requested FROM session_optimizations WHERE tenant_id=? AND owner_user_id=? AND session_id=? AND input_id=?',
        params: [...scope(job), job.origin.inputId]
      }
    ]);
    return this.decode(r[1]!.rows[0]!);
  }
  private decode(row: Record<string, unknown>): OptimizationJob {
    return { ...JSON.parse(String(row.body)), cancelRequested: Boolean(row.cancel_requested) };
  }
  async get(a: OptimizationActor, id: string) {
    const row = (
      await this.db.query(
        'SELECT body,cancel_requested FROM session_optimizations WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=?',
        [id, ...scope(a)]
      )
    ).rows[0];
    return row ? this.decode(row) : null;
  }
  async list(a: OptimizationActor) {
    return (
      await this.db.query(
        'SELECT body,cancel_requested FROM session_optimizations WHERE tenant_id=? AND owner_user_id=? AND session_id=? ORDER BY created_at,id',
        scope(a)
      )
    ).rows.map((row) => this.decode(row));
  }
  async cancel(a: OptimizationActor, id: string) {
    const r = await this.db.query(
      'UPDATE session_optimizations SET cancel_requested=1 WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=? RETURNING id',
      [id, ...scope(a)]
    );
    if (!r.rows.length) throw new OptimizationError('optimization_not_found');
  }
  async claimHoldout(job: OptimizationJob) {
    const r = await this.db.query(
      'INSERT INTO optimization_holdout_uses VALUES(?,?,?,?) ON CONFLICT DO NOTHING RETURNING job_id',
      [job.tenantId, job.userId, optimizationHoldoutDigest(job), job.id]
    );
    if (!r.rows.length) throw new OptimizationError('optimization_holdout_already_used');
  }
  async recoverInterrupted(a: OptimizationActor, id: string) {
    if ((active.get(this.db)?.get(id) ?? 0) > 0) return;
    await this.db.coordinate(`optimization-execution:${id}`, async () => {
      const job = await this.get(a, id);
      if (job?.state !== 'running') return;
      job.state = job.cancelRequested ? 'cancelled' : 'failed';
      job.failure = 'optimization_interrupted_no_replay';
      if (job.activeStep?.kind === 'model' && !job.activeStep.outcomeUnknown) {
        job.usage.unknownCalls++;
        job.activeStep.outcomeUnknown = true;
      }
      job.version++;
      await this.db.query(
        'UPDATE session_optimizations SET body=? WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=?',
        [JSON.stringify(job), id, ...scope(a)]
      );
    });
  }
  async locked<T>(
    a: OptimizationActor,
    id: string,
    work: (job: OptimizationJob, save: () => Promise<void>) => Promise<T>
  ): Promise<T> {
    let ids = active.get(this.db);
    if (!ids) {
      ids = new Map();
      active.set(this.db, ids);
    }
    ids.set(id, (ids.get(id) ?? 0) + 1);
    try {
      return await this.db.coordinate(`optimization-execution:${id}`, async () => {
        const job = await this.get(a, id);
        if (!job) throw new OptimizationError('optimization_not_found');
        return work(job, async () => {
          job.version++;
          const r = await this.db.query(
            'UPDATE session_optimizations SET body=? WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=? RETURNING cancel_requested',
            [JSON.stringify(job), id, ...scope(a)]
          );
          if (!r.rows.length) throw new OptimizationError('optimization_not_found');
          job.cancelRequested ||= Boolean(r.rows[0]!.cancel_requested);
        });
      });
    } finally {
      const count = (ids.get(id) ?? 1) - 1;
      if (count) ids.set(id, count);
      else ids.delete(id);
    }
  }
}
