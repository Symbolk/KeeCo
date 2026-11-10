import type { SqliteDatabase } from '@keeco/storage';
import {
  CreatorError,
  mergeCreatorCheckpoint,
  validateCreatorCreationJob,
  assertCreatorCreationReplay,
  type CreatorActor,
  type CreatorJob,
  type CreatorStore,
  type CreatorCheckpoint
} from '@keeco/creator-runtime';
import { newEntityId } from '@keeco/ids';
import type { CreatorTestLedger, CreatorTestRun } from '@keeco/execution-plane';

const values = (a: CreatorActor) => [a.tenantId, a.userId, a.sessionId];
const active = new WeakMap<SqliteDatabase, Map<string, number>>();
/** The SQLite owner is exclusive across processes. Resource coordination never spans a DB transaction. */
export class SqliteCreatorStore implements CreatorStore {
  static async open(db: SqliteDatabase) {
    await db.migrate('session-creations', 1, [
      {
        script: true,
        sql: `CREATE TABLE session_creations(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,session_id TEXT NOT NULL,request_key TEXT NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),created_at TEXT NOT NULL,UNIQUE(tenant_id,owner_user_id,session_id,request_key));
      CREATE TABLE session_creation_tests(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,session_id TEXT NOT NULL,operation_key TEXT NOT NULL,request_digest TEXT NOT NULL,evidence TEXT,UNIQUE(tenant_id,owner_user_id,session_id,operation_key));`
      }
    ]);
    return new SqliteCreatorStore(db);
  }
  constructor(private readonly db: SqliteDatabase) {}
  async create(job: CreatorJob) {
    validateCreatorCreationJob(job);
    const results = await this.db.transaction([
      {
        sql: 'INSERT INTO session_creations VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,owner_user_id,session_id,request_key) DO NOTHING',
        params: [job.id, ...values(job), job.requestKey, JSON.stringify(job), job.createdAt]
      },
      {
        sql: 'SELECT body FROM session_creations WHERE tenant_id=? AND owner_user_id=? AND session_id=? AND request_key=?',
        params: [...values(job), job.requestKey]
      }
    ]);
    const saved = JSON.parse(String(results[1]!.rows[0]!.body)) as CreatorJob;
    assertCreatorCreationReplay(job, saved);
    return saved;
  }
  async get(actor: CreatorActor, id: string): Promise<CreatorJob | null> {
    const row = (
      await this.db.query(
        'SELECT body FROM session_creations WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=?',
        [id, ...values(actor)]
      )
    ).rows[0];
    return row ? validateCreatorCreationJob(JSON.parse(String(row.body)), actor, id) : null;
  }
  async list(actor: CreatorActor): Promise<CreatorJob[]> {
    return (
      await this.db.query(
        'SELECT id,body FROM session_creations WHERE tenant_id=? AND owner_user_id=? AND session_id=? ORDER BY created_at,id',
        values(actor)
      )
    ).rows.map((row) =>
      validateCreatorCreationJob(JSON.parse(String(row.body)), actor, String(row.id))
    );
  }
  async requestCancellation(
    actor: CreatorActor,
    id: string,
    request: NonNullable<CreatorJob['cancellation']>
  ) {
    return this.db.coordinate(`creator-state:${id}`, async () => {
      const job = await this.get(actor, id);
      if (!job) throw new CreatorError('creator_not_found');
      if (job.state !== 'published' && !job.cancellation) {
        const previous = job.version;
        job.cancellation = structuredClone(request);
        job.state = job.activeStep ? 'cancelling' : 'cancelled';
        if (!job.confirmation?.decision) delete job.confirmation;
        job.version++;
        job.updatedAt = request.requestedAt;
        await this.save(actor, id, previous, job);
      }
      return job;
    });
  }
  private async save(actor: CreatorActor, id: string, version: number, job: CreatorJob) {
    const result = await this.db.query(
      "UPDATE session_creations SET body=? WHERE id=? AND tenant_id=? AND owner_user_id=? AND session_id=? AND json_extract(body,'$.version')=? RETURNING id",
      [JSON.stringify(job), id, ...values(actor), version]
    );
    if (!result.rows.length) throw new CreatorError('creator_version_conflict');
  }
  async tryLocked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T | undefined> {
    if ((active.get(this.db)?.get(id) ?? 0) > 0) return undefined;
    return this.locked(actor, id, work);
  }
  async locked<T>(
    actor: CreatorActor,
    id: string,
    work: (job: CreatorJob, checkpoint: CreatorCheckpoint) => Promise<T>
  ): Promise<T> {
    let ids = active.get(this.db);
    if (!ids) {
      ids = new Map();
      active.set(this.db, ids);
    }
    ids.set(id, (ids.get(id) ?? 0) + 1);
    try {
      return await this.db.coordinate(`creator-execution:${id}`, async () => {
        const job = await this.get(actor, id);
        if (!job) throw new CreatorError('creator_not_found');
        return work(job, async (step, resume) =>
          this.db.coordinate(`creator-state:${id}`, async () => {
            const current = await this.get(actor, id);
            if (!current) throw new CreatorError('creator_not_found');
            mergeCreatorCheckpoint(job, current, step, resume);
            await this.save(actor, id, current.version, job);
          })
        );
      });
    } finally {
      const count = (ids.get(id) ?? 1) - 1;
      if (count) ids.set(id, count);
      else ids.delete(id);
    }
  }
}

/** Stable test content identity; unfinished evidence is never fabricated after a crash. */
export class SqliteCreatorTestLedger implements CreatorTestLedger {
  constructor(private readonly db: SqliteDatabase) {}
  run(
    actor: CreatorActor,
    operationKey: string,
    requestDigest: string,
    execute: (run: CreatorTestRun) => Promise<import('@keeco/creator-runtime').CreatorTestEvidence>
  ) {
    const key = JSON.stringify([...values(actor), operationKey]);
    return this.db.coordinate(`creator-test:${key}`, async () => {
      const result = await this.db.transaction([
        {
          sql: 'INSERT INTO session_creation_tests(id,tenant_id,owner_user_id,session_id,operation_key,request_digest) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,owner_user_id,session_id,operation_key) DO NOTHING',
          params: [newEntityId(), ...values(actor), operationKey, requestDigest]
        },
        {
          sql: 'SELECT * FROM session_creation_tests WHERE tenant_id=? AND owner_user_id=? AND session_id=? AND operation_key=?',
          params: [...values(actor), operationKey]
        }
      ]);
      const row = result[1]!.rows[0]!;
      if (row.request_digest !== requestDigest)
        throw new CreatorError('creator_test_request_conflict');
      if (row.evidence !== null)
        return JSON.parse(
          String(row.evidence)
        ) as import('@keeco/creator-runtime').CreatorTestEvidence;
      const evidence = await execute({ id: String(row.id), actor, operationKey, requestDigest });
      await this.db.query(
        'UPDATE session_creation_tests SET evidence=? WHERE id=? AND request_digest=?',
        [JSON.stringify(evidence), row.id!, requestDigest]
      );
      return evidence;
    });
  }
}
