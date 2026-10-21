import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { RemoteRepositoryView, RepositoryCloneView } from '@keeco/contracts';
import {
  ProjectError,
  projectOwnerAccount,
  readOwnedProject,
  type ProjectActor
} from '@keeco/plugins/builtin/sessions';

export interface RepositoryCloneAdmission {
  actor: ProjectActor;
  accountId: string;
  connectionId: string;
  commandKey: string;
  repository: RemoteRepositoryView;
  name: string;
  /** Re-proves the live connection grant, never a credential or client-supplied proof. */
  validate(): Promise<void>;
}
const active = new Set<RepositoryCloneView['status']>(['queued', 'running', 'canceling']);
const lost = () =>
  new ProjectError('project_unavailable', '克隆执行归属已失效，请核对已有结果，不要重复克隆。');
const denied = () => new ProjectError('project_denied', '克隆任务不存在或不可访问。');

/** Shared ledger ownership. Expiry only records uncertainty; it never grants another executor a retry. */
export class PgRepositoryCloneStore {
  readonly ownerId = newEntityId();
  constructor(
    private readonly pool: Pool,
    private readonly leaseMs = 30_000
  ) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300_000)
      throw new Error('Invalid repository clone owner lease');
  }
  private async account(actor: ProjectActor) {
    const accountId = await projectOwnerAccount(this.pool, actor);
    if (!accountId) throw denied();
    return accountId;
  }
  private projected(record: string, cancel: boolean): RepositoryCloneView {
    const view = JSON.parse(record) as RepositoryCloneView;
    return cancel && active.has(view.status) ? { ...view, status: 'canceling' } : view;
  }
  async claim(input: RepositoryCloneAdmission) {
    await input.validate();
    if ((await this.account(input.actor)) !== input.accountId) throw denied();
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          input.accountId,
          input.connectionId,
          input.repository.provider,
          input.repository.externalId,
          input.repository.fullName,
          input.name
        ])
      )
      .digest('hex');
    const now = new Date().toISOString();
    const record: RepositoryCloneView = {
      id: newEntityId(),
      provider: input.repository.provider,
      connectionId: input.connectionId,
      repository: input.repository.fullName,
      destination: input.name,
      status: 'queued',
      phase: 'preparing',
      phasePercent: null,
      projectId: null,
      error: null,
      createdAt: now,
      updatedAt: now
    };
    const created = await this.pool.query(
      `INSERT INTO repository_clone_jobs(id,tenant_id,user_id,account_id,connection_id,command_key,digest,
        record,owner_id,lease_expires_at,project_id,repository)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+($10 * interval '1 millisecond'),$11,$12)
       ON CONFLICT(tenant_id,user_id,command_key) DO NOTHING RETURNING id`,
      [
        record.id,
        input.actor.tenantId,
        input.actor.userId,
        input.accountId,
        input.connectionId,
        input.commandKey,
        digest,
        JSON.stringify(record),
        this.ownerId,
        this.leaseMs,
        newEntityId(),
        JSON.stringify(input.repository)
      ]
    );
    const row = (
      await this.pool.query<{ id: string; digest: string; project_id: string }>(
        `SELECT id,digest,project_id FROM repository_clone_jobs WHERE tenant_id=$1 AND user_id=$2 AND command_key=$3`,
        [input.actor.tenantId, input.actor.userId, input.commandKey]
      )
    ).rows[0];
    if (!row) throw lost();
    if (row.digest !== digest)
      throw new ProjectError('project_conflict', '克隆请求内容已变化，请保留原请求查询结果。');
    await input.validate();
    return {
      created: created.rowCount === 1,
      projectId: row.project_id,
      record: await this.get(input.actor, row.id)
    };
  }
  /** A replacement API may expose an expired job, but cannot declare its process stopped. */
  private async expire(actor: ProjectActor, accountId: string) {
    await this.pool.query(
      `UPDATE repository_clone_jobs SET terminal=TRUE, record=(record::jsonb || jsonb_build_object(
        'status','interrupted','updatedAt',clock_timestamp(),
        'error','执行实例已失联，结果尚未确认。请核对已保留内容；不会自动重复克隆。'))::text
       WHERE tenant_id=$1 AND user_id=$2 AND account_id=$3 AND NOT terminal
       AND lease_expires_at<=clock_timestamp()`,
      [actor.tenantId, actor.userId, accountId]
    );
  }
  async list(actor: ProjectActor) {
    const accountId = await this.account(actor);
    await this.expire(actor, accountId);
    const rows = (
      await this.pool.query<{ record: string; cancel_requested: boolean }>(
        `SELECT record,cancel_requested FROM repository_clone_jobs
       WHERE tenant_id=$1 AND user_id=$2 AND account_id=$3 ORDER BY id DESC LIMIT 50`,
        [actor.tenantId, actor.userId, accountId]
      )
    ).rows;
    await this.account(actor);
    return rows.map((row) => this.projected(row.record, row.cancel_requested));
  }
  async get(actor: ProjectActor, id: string) {
    const accountId = await this.account(actor);
    await this.expire(actor, accountId);
    const row = (
      await this.pool.query<{ record: string; cancel_requested: boolean }>(
        `SELECT record,cancel_requested FROM repository_clone_jobs
       WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND account_id=$4`,
        [id, actor.tenantId, actor.userId, accountId]
      )
    ).rows[0];
    if (!row) throw denied();
    await this.account(actor);
    return this.projected(row.record, row.cancel_requested);
  }
  async cancel(actor: ProjectActor, id: string) {
    const record = await this.get(actor, id);
    if (active.has(record.status))
      await this.pool.query(
        `UPDATE repository_clone_jobs SET cancel_requested=TRUE
       WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND NOT terminal`,
        [id, actor.tenantId, actor.userId]
      );
    return this.get(actor, id);
  }
  /** Called only after the runner exits successfully and releases its containers. */
  async downloaded(id: string, identity: { dev: number; ino: number }) {
    const result = await this.pool.query(
      `UPDATE repository_clone_jobs SET download_identity=$3
       WHERE id=$1 AND owner_id=$2 AND NOT terminal AND NOT cancel_requested
       AND lease_expires_at>clock_timestamp() RETURNING id`,
      [id, this.ownerId, JSON.stringify({ dev: identity.dev, ino: identity.ino })]
    );
    if (result.rowCount !== 1) throw lost();
  }
  async recoveryCandidate(actor: ProjectActor, id: string, connectionId: string) {
    await this.get(actor, id);
    const accountId = await this.account(actor);
    const row = (
      await this.pool.query<{
        record: string;
        project_id: string;
        repository: string | null;
        download_identity: string | null;
        terminal: boolean;
      }>(
        `SELECT record,project_id,repository,download_identity,terminal FROM repository_clone_jobs
       WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND account_id=$4 AND connection_id=$5`,
        [id, actor.tenantId, actor.userId, accountId, connectionId]
      )
    ).rows[0];
    if (!row) throw denied();
    return {
      record: JSON.parse(row.record) as RepositoryCloneView,
      projectId: row.project_id,
      repository: row.repository ? (JSON.parse(row.repository) as RemoteRepositoryView) : null,
      identity: row.download_identity
        ? (JSON.parse(row.download_identity) as { dev: number; ino: number })
        : null,
      terminal: row.terminal
    };
  }
  /** The host holds the workspace lock and has reviewed the complete retained download.
   * Never revive execution ownership or rerun download; publish and receipt commit together. */
  async publishRecovery(
    actor: ProjectActor,
    id: string,
    connectionId: string,
    work: (db: PoolClient, projectId: string) => Promise<void>
  ) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const accountId = await projectOwnerAccount(db, actor);
      if (!accountId) throw denied();
      const row = (
        await db.query<{
          record: string;
          project_id: string;
          terminal: boolean;
          download_identity: string | null;
          repository: string | null;
        }>(
          `SELECT record,project_id,terminal,download_identity,repository FROM repository_clone_jobs
         WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND account_id=$4 AND connection_id=$5 FOR UPDATE`,
          [id, actor.tenantId, actor.userId, accountId, connectionId]
        )
      ).rows[0];
      if (!row) throw denied();
      const record = JSON.parse(row.record) as RepositoryCloneView;
      if (record.status === 'completed') {
        if (!(await readOwnedProject(db, actor, row.project_id))) throw lost();
        await db.query('COMMIT');
        return record;
      }
      if (
        !row.terminal ||
        !row.download_identity ||
        !row.repository ||
        !['failed', 'canceled', 'interrupted'].includes(record.status)
      )
        throw lost();
      await work(db, row.project_id);
      if (
        (await projectOwnerAccount(db, actor)) !== accountId ||
        !(await readOwnedProject(db, actor, row.project_id))
      )
        throw denied();
      const complete: RepositoryCloneView = {
        ...record,
        status: 'completed',
        phase: 'finished',
        phasePercent: null,
        projectId: row.project_id,
        error: null,
        updatedAt: new Date().toISOString()
      };
      await db.query('UPDATE repository_clone_jobs SET record=$2 WHERE id=$1', [
        id,
        JSON.stringify(complete)
      ]);
      await db.query('COMMIT');
      return complete;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  }
  /** A failed renewal fences every later progress/result write by this executor. */
  async heartbeat(id: string) {
    const row = (
      await this.pool.query<{ cancel_requested: boolean }>(
        `UPDATE repository_clone_jobs SET lease_expires_at=clock_timestamp()+($3 * interval '1 millisecond')
       WHERE id=$1 AND owner_id=$2 AND NOT terminal AND lease_expires_at>clock_timestamp()
       RETURNING cancel_requested`,
        [id, this.ownerId, this.leaseMs]
      )
    ).rows[0];
    if (!row) throw lost();
    return { canceled: row.cancel_requested };
  }
  /** Publish the project and its completed receipt in one database transaction.
   * The caller has already prepared the private workspace for the reserved ID. */
  async publish(
    actor: ProjectActor,
    id: string,
    work: (db: PoolClient, projectId: string) => Promise<void>
  ) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const accountId = await projectOwnerAccount(db, actor);
      if (!accountId) throw denied();
      const row = (
        await db.query<{
          record: string;
          project_id: string;
          cancel_requested: boolean;
        }>(
          `SELECT record,project_id,cancel_requested FROM repository_clone_jobs
         WHERE id=$1 AND owner_id=$2 AND tenant_id=$3 AND user_id=$4 AND account_id=$5
         AND NOT terminal AND lease_expires_at>clock_timestamp() FOR UPDATE`,
          [id, this.ownerId, actor.tenantId, actor.userId, accountId]
        )
      ).rows[0];
      if (!row) throw lost();
      if (row.cancel_requested)
        throw new ProjectError('project_busy', '克隆已请求取消，未创建项目。');
      const record = JSON.parse(row.record) as RepositoryCloneView;
      if (record.status !== 'running' || record.phase !== 'binding') throw lost();
      await work(db, row.project_id);
      if ((await projectOwnerAccount(db, actor)) !== accountId) throw denied();
      if (!(await readOwnedProject(db, actor, row.project_id)))
        throw new ProjectError('project_unavailable', '项目尚未完成创建，不能确认克隆成功。');
      const complete: RepositoryCloneView = {
        ...record,
        status: 'completed',
        phase: 'finished',
        phasePercent: null,
        projectId: row.project_id,
        error: null,
        updatedAt: new Date().toISOString()
      };
      const updated = await db.query(
        `UPDATE repository_clone_jobs SET record=$3,terminal=TRUE
         WHERE id=$1 AND owner_id=$2 AND NOT terminal AND lease_expires_at>clock_timestamp()
         RETURNING id`,
        [id, this.ownerId, JSON.stringify(complete)]
      );
      if (updated.rowCount !== 1) throw lost();
      await db.query('COMMIT');
      return complete;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  }
  async save(record: RepositoryCloneView) {
    if (record.status === 'queued' || record.status === 'completed')
      throw new Error('Clone admission and publication require their owning transactions');
    const result = await this.pool.query(
      `UPDATE repository_clone_jobs SET record=$3,terminal=$4
       WHERE id=$1 AND owner_id=$2 AND NOT terminal AND lease_expires_at>clock_timestamp()
       AND (NOT cancel_requested OR $5) RETURNING id`,
      [
        record.id,
        this.ownerId,
        JSON.stringify(record),
        !active.has(record.status),
        record.status === 'canceling' ||
          record.status === 'canceled' ||
          record.status === 'interrupted'
      ]
    );
    if (result.rowCount !== 1) throw lost();
  }
}
