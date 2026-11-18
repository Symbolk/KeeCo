import { createHash } from 'node:crypto';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { nextOccurrence, normalizeSchedule } from './contracts/schedule.js';
import {
  automationSessionProjection,
  assertAutomationDefinition,
  actorSchema,
  applyCommand,
  commandSchema,
  definitionDigest,
  definitionSchema,
  definitionOf,
  digest,
  AutomationError,
  type AutomationWriteGuard,
  type AutomationActor,
  type AutomationRun,
  type AutomationTask,
  type AutomationWork,
  type TaskCommand,
  type TaskDefinition
} from './types.js';
import type { AutomationStore } from './store-port.js';

type StoredTask = AutomationTask & { deleted: boolean };
type StoredRun = {
  run: AutomationRun;
  input: TaskDefinition;
  prepared: Record<string, unknown> | null;
  fence: number;
  attempts: number;
  leaseUntil: number | null;
  availableAt: number;
};
const bound = (n: number) => (Number.isFinite(n) ? Math.min(200, Math.max(1, Math.floor(n))) : 50);
const missing = () =>
  new AutomationError('automation_task_not_found', 404, 'Automation task not found.');
const conflict = () =>
  new AutomationError(
    'automation_idempotency_conflict',
    409,
    'Write key already used for a different request.'
  );

/** Durable occurrence authority. Timers only wake the shared dispatcher; persisted cursors own catch-up. */
export class SqliteAutomationStore implements AutomationStore {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly now: () => Date,
    private readonly project?: (
      run: AutomationRun
    ) => Promise<Pick<AutomationRun, 'sessionId' | 'pendingInteraction'>>
  ) {}
  async sessionMetadata(actor: AutomationActor, sessionIds: readonly string[]) {
    if (!sessionIds.length) return {};
    const { rows } = await this.db.query(
      `SELECT s.id,s.title,s.title_source,r.scheduled_at,json_extract(r.facts,'$.input.name') AS task_name,
              json_extract(r.facts,'$.prepared.submission.prompt') AS entry_prompt
         FROM sessions s JOIN session_aliases a ON a.session_id=s.id AND a.tenant_id=s.tenant_id
         JOIN automation_runs r ON r.tenant_id=a.tenant_id AND r.id=a.source_id
         WHERE a.source_kind='agent-execution' AND r.tenant_id=? AND r.owner_user_id=?
           AND s.id IN (SELECT value FROM json_each(?))`,
      [actor.tenantId, actor.userId, JSON.stringify(sessionIds)]
    );
    return Object.fromEntries(
      rows.map((row) => [
        String(row.id),
        automationSessionProjection({
          title: String(row.title),
          title_source: row.title_source == null ? null : String(row.title_source),
          task_name: String(row.task_name),
          scheduled_at: String(row.scheduled_at),
          entry_prompt: row.entry_prompt == null ? null : String(row.entry_prompt)
        })
      ])
    );
  }
  static async open(
    db: SqliteDatabase,
    options: {
      now?: () => Date;
      project?: (
        run: AutomationRun
      ) => Promise<Pick<AutomationRun, 'sessionId' | 'pendingInteraction'>>;
    } = {}
  ) {
    await db.migrate('automation', 1, [
      {
        sql: `CREATE TABLE automation_tasks(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, facts TEXT NOT NULL);
      CREATE TABLE automation_runs(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES automation_tasks(id), tenant_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, scheduled_at TEXT NOT NULL, facts TEXT NOT NULL, UNIQUE(task_id,scheduled_at));
      CREATE INDEX automation_runs_owner ON automation_runs(tenant_id,owner_user_id);
      CREATE TABLE automation_write_receipts(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,command_key TEXT NOT NULL,request_digest TEXT NOT NULL,task_id TEXT NOT NULL REFERENCES automation_tasks(id),PRIMARY KEY(tenant_id,owner_user_id,command_key));`,
        script: true
      }
    ]);
    const changeSql =
      'CREATE TABLE automation_change_cursors(task_id TEXT PRIMARY KEY REFERENCES automation_tasks(id) ON DELETE CASCADE,definition_digest TEXT NOT NULL,cursor TEXT NOT NULL)';
    const originalChangeSql = changeSql.replace(' ON DELETE CASCADE', '');
    const version = Number(
      (
        await db.query(
          "SELECT version FROM keeco_schema_versions WHERE domain='automation-changes'"
        )
      ).rows[0]?.version ?? 0
    );
    if (version <= 1) {
      // Two v1 statements reached local development hosts. Verify the exact known
      // history before upgrading; never rewrite a stored checksum or accept unknown SQL.
      const recorded = (
        await db.query(
          "SELECT checksum FROM keeco_domain_migrations WHERE domain='automation-changes' AND version=1"
        )
      ).rows[0]?.checksum;
      const expandedChecksum = createHash('sha256')
        .update(JSON.stringify([{ sql: changeSql }]))
        .digest('hex');
      await db.migrate('automation-changes', 1, [
        { sql: recorded === expandedChecksum ? changeSql : originalChangeSql }
      ]);
    }
    await db.migrate('automation-changes', 2, [
      {
        script: true,
        sql: `
      ALTER TABLE automation_change_cursors RENAME TO automation_change_cursors_v1;
      ${changeSql};
      INSERT INTO automation_change_cursors(task_id,definition_digest,cursor)
        SELECT task_id,definition_digest,cursor FROM automation_change_cursors_v1;
      DROP TABLE automation_change_cursors_v1;
    `
      }
    ]);
    return new SqliteAutomationStore(db, options.now ?? (() => new Date()), options.project);
  }
  private async tasks() {
    return (await this.db.query('SELECT facts FROM automation_tasks')).rows.map(
      (row) => JSON.parse(String(row.facts)) as StoredTask
    );
  }
  private async runs() {
    return (await this.db.query('SELECT facts FROM automation_runs')).rows.map(
      (row) => JSON.parse(String(row.facts)) as StoredRun
    );
  }
  private async read(actor: AutomationActor, id: string, includeDeleted = false) {
    const row = (
      await this.db.query(
        'SELECT facts FROM automation_tasks WHERE id=? AND tenant_id=? AND owner_user_id=?',
        [id, actor.tenantId, actor.userId]
      )
    ).rows[0];
    const task = row ? (JSON.parse(String(row.facts)) as StoredTask) : null;
    if (!task || (task.deleted && !includeDeleted)) throw missing();
    return task;
  }
  private task(task: StoredTask): AutomationTask {
    const { deleted: _deleted, ...value } = task;
    return value;
  }
  private updateRun(value: StoredRun, before: StoredRun): SqliteStatement {
    return {
      sql: 'UPDATE automation_runs SET facts=? WHERE id=? AND facts=? RETURNING id',
      params: [JSON.stringify(value), value.run.id, JSON.stringify(before)],
      expectRows: 1
    };
  }
  private skip(rows: StoredRun[], taskId: string, reason: string): SqliteStatement[] {
    return rows
      .filter(
        (row) => row.run.taskId === taskId && row.run.status === 'pending' && row.attempts === 0
      )
      .map((row) =>
        this.updateRun(
          {
            ...row,
            run: { ...row.run, status: 'skipped', reason, finishedAt: this.now().toISOString() }
          },
          row
        )
      );
  }
  async get(actor: AutomationActor, id: string) {
    return this.task(await this.read(actorSchema.parse(actor), id));
  }
  async list(actor: AutomationActor, limit = 50, includePaused = true) {
    actor = actorSchema.parse(actor);
    return (await this.tasks())
      .filter(
        (t) =>
          t.tenantId === actor.tenantId &&
          t.ownerUserId === actor.userId &&
          !t.deleted &&
          (includePaused || t.enabled)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, bound(limit))
      .map((t) => this.task(t));
  }
  async findWrite(actor: AutomationActor, key: string) {
    actor = actorSchema.parse(actor);
    if (!key.trim())
      throw new AutomationError('automation_write_key_required', 400, 'A write key is required.');
    const row = (
      await this.db.query(
        'SELECT task_id FROM automation_write_receipts WHERE tenant_id=? AND owner_user_id=? AND command_key=?',
        [actor.tenantId, actor.userId, key.trim()]
      )
    ).rows[0];
    return row ? this.get(actor, String(row.task_id)) : null;
  }
  async write(
    actor: AutomationActor,
    input: TaskCommand,
    taskId?: string,
    guard?: AutomationWriteGuard
  ) {
    actor = actorSchema.parse(actor);
    const command = commandSchema.parse(input);
    const request =
      taskId && command.patchFields
        ? {
            patch: Object.fromEntries(
              [...new Set(command.patchFields)]
                .sort()
                .map((field) => [
                  field,
                  field === 'schedule'
                    ? normalizeSchedule(command[field])
                    : definitionSchema.shape[field].parse(command[field])
                ])
            )
          }
        : applyCommand(command);
    const requestDigest = digest({
      actor,
      operation: taskId ? 'update' : 'create',
      taskId,
      request,
      expectedDefinitionDigest: command.expectedDefinitionDigest
    });
    return this.db.coordinate('automation', async () => {
      if (command.idempotencyKey) {
        const receipt = (
          await this.db.query(
            'SELECT request_digest,task_id FROM automation_write_receipts WHERE tenant_id=? AND owner_user_id=? AND command_key=?',
            [actor.tenantId, actor.userId, command.idempotencyKey]
          )
        ).rows[0];
        if (receipt) {
          if (receipt.request_digest !== requestDigest) throw conflict();
          return this.get(actor, String(receipt.task_id));
        }
      }
      const current = taskId ? await this.read(actor, taskId) : undefined;
      if (current) assertAutomationDefinition(current, command.expectedDefinitionDigest);
      const definition = applyCommand(command, current);
      const now = this.now();
      const next = definition.enabled ? nextOccurrence(definition.schedule, now) : null;
      definition.enabled =
        definition.enabled && (next !== null || definition.schedule.kind === 'change');
      const task: StoredTask = {
        ...definition,
        id: taskId ?? newEntityId(),
        tenantId: actor.tenantId,
        ownerUserId: actor.userId,
        version: (current?.version ?? 0) + 1,
        definitionDigest: definitionDigest(actor, definition),
        nextDueAt: next?.toISOString() ?? null,
        lastRunAt: current?.lastRunAt ?? null,
        createdAt: current?.createdAt ?? now.toISOString(),
        updatedAt: now.toISOString(),
        deleted: false
      };
      const statements: SqliteStatement[] = [
        current
          ? {
              sql: 'UPDATE automation_tasks SET facts=? WHERE id=? AND facts=? RETURNING id',
              params: [JSON.stringify(task), task.id, JSON.stringify(current)],
              expectRows: 1
            }
          : {
              sql: 'INSERT INTO automation_tasks VALUES(?,?,?,?)',
              params: [task.id, task.tenantId, task.ownerUserId, JSON.stringify(task)]
            }
      ];
      if (!definition.enabled)
        statements.push(...this.skip(await this.runs(), task.id, 'task_paused'));
      if (command.idempotencyKey)
        statements.push({
          sql: 'INSERT INTO automation_write_receipts VALUES(?,?,?,?,?)',
          params: [actor.tenantId, actor.userId, command.idempotencyKey, requestDigest, task.id]
        });
      const commit = async () => {
        await this.db.transaction(statements);
        return this.get(actor, task.id);
      };
      return guard ? guard(commit) : commit();
    });
  }
  setEnabled(actor: AutomationActor, id: string, enabled: boolean) {
    return this.write(actor, { enabled, patchFields: ['enabled'] }, id);
  }
  async delete(actor: AutomationActor, id: string, expectedDefinitionDigest?: string) {
    actor = actorSchema.parse(actor);
    await this.db.coordinate('automation', async () => {
      const current = await this.read(actor, id, true);
      assertAutomationDefinition(current, expectedDefinitionDigest);
      if (current.deleted) return;
      const task = {
        ...current,
        deleted: true,
        enabled: false,
        nextDueAt: null,
        updatedAt: this.now().toISOString(),
        version: current.version + 1
      };
      await this.db.transaction([
        {
          sql: 'UPDATE automation_tasks SET facts=? WHERE id=? AND facts=? RETURNING id',
          params: [JSON.stringify(task), id, JSON.stringify(current)],
          expectRows: 1
        },
        ...this.skip(await this.runs(), id, 'task_deleted')
      ]);
    });
  }
  async listRuns(actor: AutomationActor, taskId?: string, limit = 50, runId?: string) {
    actor = actorSchema.parse(actor);
    const rows = (
      await this.db.query(
        'SELECT facts FROM automation_runs WHERE tenant_id=? AND owner_user_id=? AND (? IS NULL OR id=?)',
        [actor.tenantId, actor.userId, runId ?? null, runId ?? null]
      )
    ).rows
      .map((row) => JSON.parse(String(row.facts)) as StoredRun)
      .filter((r) => !taskId || r.run.taskId === taskId)
      .sort(
        (a, b) => b.run.createdAt.localeCompare(a.run.createdAt) || b.run.id.localeCompare(a.run.id)
      )
      .slice(0, bound(limit));
    return Promise.all(
      rows.map(async (row) => ({
        ...row.run,
        taskName: row.input.name,
        agentId: row.input.agentId,
        schedule: row.input.schedule,
        ...(await this.project?.(row.run))
      }))
    );
  }
  async inFlight(actor: AutomationActor, id: string) {
    actor = actorSchema.parse(actor);
    return (await this.runs())
      .map((row) => row.run)
      .filter(
        (r) =>
          r.tenantId === actor.tenantId &&
          r.ownerUserId === actor.userId &&
          r.taskId === id &&
          r.status === 'running' &&
          r.agentExecutionId !== null
      );
  }
  async materializeDue(limit = 50) {
    return this.db.coordinate('automation', async () => {
      const now = this.now();
      const due = (await this.tasks())
        .filter((t) => !t.deleted && t.enabled && t.nextDueAt && new Date(t.nextDueAt) <= now)
        .sort((a, b) => a.nextDueAt!.localeCompare(b.nextDueAt!) || a.id.localeCompare(b.id))
        .slice(0, bound(limit));
      const statements: SqliteStatement[] = [];
      for (const task of due) {
        const next = nextOccurrence(task.schedule, new Date(task.nextDueAt!));
        const run: StoredRun = {
          run: {
            id: newEntityId(),
            tenantId: task.tenantId,
            ownerUserId: task.ownerUserId,
            taskId: task.id,
            status: 'pending',
            scheduledAt: task.nextDueAt!,
            startedAt: null,
            finishedAt: null,
            agentExecutionId: null,
            reason: null,
            createdAt: now.toISOString()
          },
          input: definitionOf(task),
          prepared: null,
          fence: 0,
          attempts: 0,
          leaseUntil: null,
          availableAt: now.getTime()
        };
        statements.push(
          {
            sql: 'INSERT INTO automation_runs VALUES(?,?,?,?,?,?)',
            params: [
              run.run.id,
              task.id,
              task.tenantId,
              task.ownerUserId,
              run.run.scheduledAt,
              JSON.stringify(run)
            ]
          },
          {
            sql: 'UPDATE automation_tasks SET facts=? WHERE id=? AND facts=? RETURNING id',
            params: [
              JSON.stringify({
                ...task,
                nextDueAt: next?.toISOString() ?? null,
                lastRunAt: task.nextDueAt,
                enabled: next !== null,
                updatedAt: now.toISOString(),
                version: task.version + 1
              }),
              task.id,
              JSON.stringify(task)
            ],
            expectRows: 1
          }
        );
      }
      if (statements.length) await this.db.transaction(statements);
      return due.length;
    });
  }
  async watched(limit = 200, afterId = '') {
    return (await this.tasks())
      .filter((t) => !t.deleted && t.enabled && t.schedule.kind === 'change' && t.id > afterId)
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, bound(limit));
  }
  async observeChange(observed: AutomationTask, cursor: string) {
    return this.db.coordinate('automation', async () => {
      const task = await this.read(
        { tenantId: observed.tenantId, userId: observed.ownerUserId },
        observed.id
      );
      if (!task.enabled || task.version !== observed.version || task.schedule.kind !== 'change')
        return false;
      const prior = (
        await this.db.query('SELECT * FROM automation_change_cursors WHERE task_id=?', [task.id])
      ).rows[0];
      const sourceDigest = digest({
        source: task.schedule.source,
        resource: task.schedule.resource
      });
      const before =
        prior?.definition_digest === sourceDigest
          ? String(prior.cursor)
          : task.schedule.initialCursor;
      if (before === cursor) return false;
      if (
        (await this.runs()).some(
          (r) => r.run.taskId === task.id && ['pending', 'running'].includes(r.run.status)
        )
      )
        return false;
      const now = this.now();
      // Snapshot observations coalesce while busy; do not claim an event-complete stream.
      const statements: SqliteStatement[] = [
        {
          sql: 'INSERT INTO automation_change_cursors VALUES(?,?,?) ON CONFLICT(task_id) DO UPDATE SET definition_digest=excluded.definition_digest,cursor=excluded.cursor',
          params: [task.id, sourceDigest, cursor]
        }
      ];
      if (before !== undefined) {
        const run: StoredRun = {
          run: {
            id: newEntityId(),
            tenantId: task.tenantId,
            ownerUserId: task.ownerUserId,
            taskId: task.id,
            status: 'pending',
            scheduledAt: now.toISOString(),
            startedAt: null,
            finishedAt: null,
            agentExecutionId: null,
            reason: 'source_changed',
            createdAt: now.toISOString()
          },
          input: definitionOf(task),
          prepared: null,
          fence: 0,
          attempts: 0,
          leaseUntil: null,
          availableAt: now.getTime()
        };
        statements.push({
          sql: 'INSERT INTO automation_runs VALUES(?,?,?,?,?,?)',
          params: [
            run.run.id,
            task.id,
            task.tenantId,
            task.ownerUserId,
            run.run.scheduledAt,
            JSON.stringify(run)
          ]
        });
      }
      await this.db.transaction(statements);
      return before !== undefined;
    });
  }
  async claim(leaseMs = 120_000): Promise<AutomationWork | null> {
    if (!Number.isInteger(leaseMs) || leaseMs < 1 || leaseMs > 600_000)
      throw new Error('Invalid automation lease');
    return this.db.coordinate('automation', async () => {
      const now = this.now().getTime();
      const row = (await this.runs())
        .filter(
          (r) =>
            ['pending', 'running'].includes(r.run.status) &&
            r.availableAt <= now &&
            (r.leaseUntil === null || r.leaseUntil <= now)
        )
        .sort((a, b) => a.availableAt - b.availableAt || a.run.id.localeCompare(b.run.id))[0];
      if (!row) return null;
      const next = {
        ...row,
        fence: row.fence + 1,
        attempts: row.attempts + 1,
        leaseUntil: now + leaseMs
      };
      await this.db.transaction([this.updateRun(next, row)]);
      return {
        run: next.run,
        input: next.input,
        prepared: next.prepared,
        fence: String(next.fence),
        attempts: next.attempts
      };
    });
  }
  private async mutate(work: AutomationWork, change: (row: StoredRun) => StoredRun | null) {
    return this.db.coordinate('automation', async () => {
      const row = (await this.runs()).find(
        (r) =>
          r.run.id === work.run.id &&
          r.run.tenantId === work.run.tenantId &&
          r.run.ownerUserId === work.run.ownerUserId
      );
      if (
        !row ||
        String(row.fence) !== work.fence ||
        !row.leaseUntil ||
        row.leaseUntil <= this.now().getTime()
      )
        return false;
      const next = change(row);
      if (!next) return false;
      await this.db.transaction([this.updateRun(next, row)]);
      return true;
    });
  }
  savePrepared(work: AutomationWork, prepared: Record<string, unknown>) {
    return this.mutate(work, (row) =>
      row.run.status === 'pending' && (!row.prepared || digest(row.prepared) === digest(prepared))
        ? { ...row, prepared }
        : null
    );
  }
  started(work: AutomationWork, executionId: string) {
    if (!executionId.trim()) throw new Error('Execution authority must return a real ID');
    return this.mutate(work, (row) =>
      row.run.status === 'pending' && row.prepared
        ? {
            ...row,
            run: {
              ...row.run,
              status: 'running',
              agentExecutionId: executionId,
              startedAt: row.run.startedAt ?? this.now().toISOString()
            },
            leaseUntil: null,
            availableAt: this.now().getTime()
          }
        : null
    );
  }
  finish(
    work: AutomationWork,
    status: 'succeeded' | 'failed' | 'skipped',
    reason: string | null = null
  ) {
    if (reason && reason.length > 500) throw new Error('Automation reason exceeds 500 characters');
    return this.mutate(work, (row) =>
      ['pending', 'running'].includes(row.run.status) &&
      (status !== 'succeeded' || (row.run.status === 'running' && !!row.run.agentExecutionId))
        ? {
            ...row,
            run: { ...row.run, status, reason, finishedAt: this.now().toISOString() },
            leaseUntil: null
          }
        : null
    );
  }
  release(work: AutomationWork, delayMs: number) {
    if (!Number.isInteger(delayMs) || delayMs < 1 || delayMs > 86_400_000)
      throw new Error('Invalid automation retry delay');
    return this.mutate(work, (row) =>
      ['pending', 'running'].includes(row.run.status)
        ? { ...row, leaseUntil: null, availableAt: this.now().getTime() + delayMs }
        : null
    );
  }
  async settleCanceling(id: string, reason: string) {
    if (reason.length > 500) throw new Error('Automation reason exceeds 500 characters');
    return this.db.coordinate('automation', async () => {
      const row = (await this.runs()).find((r) => r.run.id === id);
      if (
        !row ||
        row.run.status !== 'running' ||
        (row.leaseUntil !== null && row.leaseUntil > this.now().getTime())
      )
        return false;
      await this.db.transaction([
        this.updateRun(
          {
            ...row,
            run: { ...row.run, status: 'failed', reason, finishedAt: this.now().toISOString() },
            leaseUntil: null
          },
          row
        )
      ]);
      return true;
    });
  }
}
