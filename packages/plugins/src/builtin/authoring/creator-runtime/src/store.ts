import type { Pool } from 'pg';
import {
  assertCreatorCreationReplay,
  assertCreatorCreationUnchanged,
  validateCreatorCreationJob
} from './creation-evidence.js';
import {
  CreatorError,
  type CreatorActor,
  type CreatorJob,
  type CreatorStore,
  type CreatorCheckpoint,
  type CreatorStep
} from './types.js';

export function mergeCreatorCheckpoint(
  job: CreatorJob,
  current: CreatorJob,
  step?: CreatorStep | null,
  resume?: Parameters<CreatorCheckpoint>[1]
): void {
  assertCreatorCreationUnchanged(job, current);
  const decisions = new Map((current.publicationDecisions ?? []).map((entry) => [entry.id, entry]));
  for (const confirmation of [current.confirmation, job.confirmation]) {
    if (confirmation?.decision && !decisions.has(confirmation.id))
      decisions.set(confirmation.id, structuredClone(confirmation));
  }
  if (decisions.size) job.publicationDecisions = [...decisions.values()];
  if (resume) {
    if (current.version !== resume.expectedVersion)
      throw new CreatorError('creator_version_conflict');
    if (
      current.state !== 'cancelled' ||
      !current.cancellation ||
      current.activeStep ||
      step ||
      job.generation !== current.generation + 1
    )
      throw new CreatorError('creator_not_resumable');
    job.resumptions = [
      ...(current.resumptions ?? []),
      {
        cancellation: structuredClone(current.cancellation),
        at: job.updatedAt,
        actorUserId: job.userId,
        source: structuredClone(resume.source)
      }
    ];
    delete job.cancellation;
    delete job.confirmation;
    delete job.activeStep;
    job.version = current.version + 1;
    return;
  }
  if (step && current.cancellation) throw new CreatorError('creator_cancelled');
  if (current.cancellation) job.cancellation = structuredClone(current.cancellation);
  if (step) job.activeStep = structuredClone(step);
  else if (step === null) delete job.activeStep;
  job.version = Math.max(job.version, current.version + 1);
  if (job.cancellation) {
    job.state = job.activeStep ? 'cancelling' : 'cancelled';
    if (!job.confirmation?.decision) delete job.confirmation;
  }
}

const owns = (actor: CreatorActor, job: CreatorJob) =>
  actor.tenantId === job.tenantId &&
  actor.userId === job.userId &&
  actor.sessionId === job.sessionId;

export class MemoryCreatorStore implements CreatorStore {
  private readonly jobs = new Map<string, CreatorJob>();
  private readonly locks = new Map<string, Promise<void>>();

  async tryLocked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T | undefined> {
    if (this.locks.has(id)) return undefined;
    return this.locked(actor, id, work);
  }

  async create(job: CreatorJob): Promise<CreatorJob> {
    validateCreatorCreationJob(job);
    const previous = [...this.jobs.values()].find(
      (entry) => owns(job, entry) && entry.requestKey === job.requestKey
    );
    if (previous) {
      assertCreatorCreationReplay(job, previous);
      return structuredClone(previous);
    }
    if (this.jobs.has(job.id)) throw new CreatorError('creator_id_conflict');
    this.jobs.set(job.id, structuredClone(job));
    return structuredClone(job);
  }

  async get(actor: CreatorActor, id: string): Promise<CreatorJob | null> {
    const job = this.jobs.get(id);
    return job && owns(actor, job)
      ? structuredClone(validateCreatorCreationJob(job, actor, id))
      : null;
  }

  async list(actor: CreatorActor): Promise<CreatorJob[]> {
    return [...this.jobs.values()]
      .filter((job) => owns(actor, job))
      .map((job) => structuredClone(validateCreatorCreationJob(job, actor)));
  }

  async requestCancellation(
    actor: CreatorActor,
    id: string,
    request: NonNullable<CreatorJob['cancellation']>
  ): Promise<CreatorJob> {
    const job = this.jobs.get(id);
    if (!job || !owns(actor, job)) throw new CreatorError('creator_not_found');
    validateCreatorCreationJob(job, actor, id);
    if (job.state !== 'published' && !job.cancellation) {
      job.cancellation = structuredClone(request);
      job.state = job.activeStep ? 'cancelling' : 'cancelled';
      if (!job.confirmation?.decision) delete job.confirmation;
      job.version++;
      job.updatedAt = request.requestedAt;
    }
    return structuredClone(job);
  }

  async locked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(id, current);
    await previous;
    try {
      const job = await this.get(actor, id);
      if (!job) throw new CreatorError('creator_not_found');
      return await work(job, async (step, resume) => {
        mergeCreatorCheckpoint(job, this.jobs.get(id)!, step, resume);
        this.jobs.set(id, structuredClone(job));
      });
    } finally {
      release();
      if (this.locks.get(id) === current) this.locks.delete(id);
    }
  }
}

/** Session advisory lock plus autocommitted checkpoints: external IO never
 * spans a SQL transaction. Domain operations still require stable idempotency. */
export class PgCreatorStore implements CreatorStore {
  constructor(private readonly pool: Pool) {}

  tryLocked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T | undefined> {
    return this.withLock(actor, id, work, false);
  }

  async create(job: CreatorJob): Promise<CreatorJob> {
    validateCreatorCreationJob(job);
    const result = await this.pool.query<{ body: CreatorJob }>(
      `INSERT INTO session_creations (id,tenant_id,owner_user_id,session_id,request_key,body)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,owner_user_id,session_id,request_key)
       DO UPDATE SET request_key=EXCLUDED.request_key RETURNING body`,
      [job.id, job.tenantId, job.userId, job.sessionId, job.requestKey, job]
    );
    const saved = result.rows[0]!.body;
    assertCreatorCreationReplay(job, saved);
    return saved;
  }

  async get(actor: CreatorActor, id: string): Promise<CreatorJob | null> {
    const result = await this.pool.query<{ body: CreatorJob }>(
      'SELECT body FROM session_creations WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND session_id=$4',
      [id, actor.tenantId, actor.userId, actor.sessionId]
    );
    return result.rows[0] ? validateCreatorCreationJob(result.rows[0].body, actor, id) : null;
  }

  async list(actor: CreatorActor): Promise<CreatorJob[]> {
    const result = await this.pool.query<{ id: string; body: CreatorJob }>(
      'SELECT id,body FROM session_creations WHERE tenant_id=$1 AND owner_user_id=$2 AND session_id=$3 ORDER BY created_at',
      [actor.tenantId, actor.userId, actor.sessionId]
    );
    return result.rows.map((row) => validateCreatorCreationJob(row.body, actor, row.id));
  }

  async requestCancellation(
    actor: CreatorActor,
    id: string,
    request: NonNullable<CreatorJob['cancellation']>
  ): Promise<CreatorJob> {
    const result = await this.pool.query<{ body: CreatorJob }>(
      `UPDATE session_creations SET body = CASE
         WHEN body->>'state' = 'published' OR body ? 'cancellation' THEN body
         ELSE (CASE WHEN body->'confirmation' ? 'decision' THEN body ELSE body - 'confirmation' END) ||
           jsonb_build_object('cancellation',$5::jsonb,'state',CASE WHEN body ? 'activeStep' THEN 'cancelling' ELSE 'cancelled' END,
             'version',(body->>'version')::int+1,'updatedAt',$5::jsonb->>'requestedAt') END,
         updated_at=now()
       WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND session_id=$4 RETURNING body`,
      [id, actor.tenantId, actor.userId, actor.sessionId, request]
    );
    if (!result.rows[0]) throw new CreatorError('creator_not_found');
    return validateCreatorCreationJob(result.rows[0].body, actor, id);
  }

  locked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T> {
    return this.withLock(actor, id, work, true) as Promise<T>;
  }

  private async withLock<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>,
    wait: boolean
  ): Promise<T | undefined> {
    const client = await this.pool.connect();
    const key = `creator:${actor.tenantId}:${actor.userId}:${actor.sessionId}:${id}`;
    let acquired = false;
    try {
      if (wait) await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [key]);
      else {
        const attempt = await client.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired',
          [key]
        );
        if (!attempt.rows[0]!.acquired) return undefined;
      }
      acquired = true;
      const result = await client.query<{ body: CreatorJob }>(
        'SELECT body FROM session_creations WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND session_id=$4',
        [id, actor.tenantId, actor.userId, actor.sessionId]
      );
      const job = result.rows[0]?.body;
      if (!job) throw new CreatorError('creator_not_found');
      validateCreatorCreationJob(job, actor, id);
      return await work(job, async (step, resume) => {
        // Only the checkpoint spans a row transaction. Cancellation never waits for external IO.
        await client.query('BEGIN');
        try {
          const current = await client.query<{ body: CreatorJob }>(
            'SELECT body FROM session_creations WHERE id=$1 FOR UPDATE',
            [id]
          );
          mergeCreatorCheckpoint(job, current.rows[0]!.body, step, resume);
          await client.query('UPDATE session_creations SET body=$2,updated_at=now() WHERE id=$1', [
            id,
            job
          ]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      });
    } finally {
      try {
        if (acquired)
          await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
        client.release();
      } catch (error) {
        client.release(error instanceof Error ? error : new Error('Creator lock release failed'));
      }
    }
  }
}
