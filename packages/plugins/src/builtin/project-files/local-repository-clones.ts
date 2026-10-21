import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage/local';
import type { ConnectorInvokeContext } from '@keeco/connections';
import type {
  RemoteRepositoryView,
  RepositoryCloneRequest,
  RepositoryCloneView
} from '@keeco/contracts';
import { ProjectError, type ProjectActor, type SqliteProjects } from '../sessions/index.js';
import type { LocalProjectFolders } from '../projects/local-folders.js';
import {
  NativeRepositoryCloneRunner,
  type RepositoryCloneRunner
} from './repository-clone-runner.js';
import type { Context, Plugin } from '@keeco/cordis';

type Authority = NonNullable<ConnectorInvokeContext['authority']>;
export interface RepositoryCloneStart {
  request: RepositoryCloneRequest;
  repository: RemoteRepositoryView;
  token: string;
  login: string;
  authority: Authority;
}
/** Durable job ownership; secrets and live cancellation handles are deliberately not persisted. */
export class LocalRepositoryClones {
  private readonly lifetime = new AbortController();
  private readonly jobs = new Map<
    string,
    { cancel: AbortController; done: Promise<void>; record: RepositoryCloneView }
  >();
  constructor(
    private readonly db: SqliteDatabase,
    private readonly projects: SqliteProjects,
    private readonly folders: LocalProjectFolders,
    private readonly runner: RepositoryCloneRunner = new NativeRepositoryCloneRunner()
  ) {}
  async initialize() {
    await this.db.migrate('repository-clones', 1, [
      {
        sql: `CREATE TABLE repository_clones(
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES identity_accounts(id),
      command_key TEXT NOT NULL, digest TEXT NOT NULL, record TEXT NOT NULL, UNIQUE(tenant_id,user_id,command_key))`
      }
    ]);
    for (const row of (
      await this.db.query(
        "SELECT id,record FROM repository_clones WHERE json_extract(record,'$.status') IN ('queued','running','canceling')"
      )
    ).rows) {
      const record = JSON.parse(String(row.record)) as RepositoryCloneView;
      record.status = 'interrupted';
      record.error = '宿主重启，克隆结果未确认。请检查已保留的目标目录；不会自动重复克隆。';
      record.updatedAt = new Date().toISOString();
      await this.db.query('UPDATE repository_clones SET record=? WHERE id=?', [
        JSON.stringify(record),
        row.id!
      ]);
    }
  }
  private async owned(actor: ProjectActor, id?: string) {
    await this.projects.list(actor);
    return this.db.query(
      `SELECT c.id,c.record FROM repository_clones c
      JOIN identity_accounts a ON a.id=c.account_id AND a.status='active'
      JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
      WHERE c.tenant_id=? AND c.user_id=? AND u.id=? AND u.tenant_id=? ${id ? 'AND c.id=?' : ''} ORDER BY c.id DESC LIMIT 50`,
      [actor.tenantId, actor.userId, actor.userId, actor.tenantId, ...(id ? [id] : [])]
    );
  }
  async list(actor: ProjectActor) {
    return (await this.owned(actor)).rows.map((row) => ({
      ...(this.jobs.get(String(row.id))?.record ??
        (JSON.parse(String(row.record)) as RepositoryCloneView))
    }));
  }
  async get(actor: ProjectActor, id: string) {
    const row = (await this.owned(actor, id)).rows[0];
    if (!row) throw new ProjectError('project_denied', '克隆任务不存在或不可访问。');
    return {
      ...(this.jobs.get(id)?.record ?? (JSON.parse(String(row.record)) as RepositoryCloneView))
    };
  }
  async cancel(actor: ProjectActor, id: string) {
    await this.get(actor, id);
    const job = this.jobs.get(id);
    if (job && ['queued', 'running'].includes(job.record.status)) {
      job.record.status = 'canceling';
      job.cancel.abort();
      // The durable terminal state is written only after the worker has stopped.
    }
    return job ? { ...job.record } : this.get(actor, id);
  }
  async start(input: RepositoryCloneStart): Promise<RepositoryCloneView> {
    const { authority, request, repository } = input;
    const actor = { tenantId: authority.tenantId, userId: authority.userId };
    this.lifetime.signal.throwIfAborted();
    await authority.revalidate();
    return this.db.coordinate(`repository-clone:${actor.tenantId}:${actor.userId}`, async () => {
      const digest = createHash('sha256')
        .update(
          JSON.stringify([
            repository.provider,
            repository.externalId,
            repository.fullName,
            authority.connectionId,
            request.directoryName,
            request.selectionToken
          ])
        )
        .digest('hex');
      const prior = (
        await this.db.query(
          'SELECT id,digest FROM repository_clones WHERE tenant_id=? AND user_id=? AND command_key=?',
          [actor.tenantId, actor.userId, request.commandKey]
        )
      ).rows[0];
      if (prior) {
        if (prior.digest !== digest)
          throw new ProjectError('project_conflict', '克隆请求内容已经变化，请重新发起。');
        return this.get(actor, String(prior.id));
      }
      const target = await this.folders.prepareChild(
        actor,
        request.selectionToken,
        request.directoryName
      );
      await authority.revalidate();
      const at = new Date().toISOString();
      const record: RepositoryCloneView = {
        id: newEntityId(),
        provider: repository.provider,
        connectionId: authority.connectionId,
        repository: repository.fullName,
        destination: target.path,
        status: 'queued',
        phase: 'preparing',
        phasePercent: null,
        projectId: null,
        error: null,
        createdAt: at,
        updatedAt: at
      };
      await this.db.query(
        'INSERT INTO repository_clones(id,tenant_id,user_id,account_id,command_key,digest,record) VALUES(?,?,?,?,?,?,?)',
        [
          record.id,
          actor.tenantId,
          actor.userId,
          authority.accountId,
          request.commandKey,
          digest,
          JSON.stringify(record)
        ]
      );
      const cancel = new AbortController();
      const signal = AbortSignal.any([cancel.signal, this.lifetime.signal, authority.lifetime]);
      const done = this.execute(input, record, target, signal, cancel).then(
        () => {
          this.jobs.delete(record.id);
        },
        () => {
          // Retain the observed terminal state if its durable write fails. Otherwise a
          // stale running row would make clients poll forever after the worker exits.
          record.status = 'interrupted';
          record.error = '执行已结束，但最终状态未能保存。请检查项目与目标目录；不会自动重复克隆。';
          record.updatedAt = new Date().toISOString();
        }
      );
      this.jobs.set(record.id, { cancel, done, record });
      return { ...record };
    });
  }
  private async execute(
    input: RepositoryCloneStart,
    record: RepositoryCloneView,
    target: Awaited<ReturnType<LocalProjectFolders['prepareChild']>>,
    signal: AbortSignal,
    cancel: AbortController
  ) {
    let writes: Promise<unknown> = Promise.resolve();
    const persist = () => {
      record.updatedAt = new Date().toISOString();
      const serialized = JSON.stringify(record);
      const save = () =>
        this.db.query('UPDATE repository_clones SET record=? WHERE id=?', [serialized, record.id]);
      writes = writes.then(save, save);
      return writes;
    };
    let guard: (() => Promise<void>) | undefined,
      monitoring = false,
      refusal: string | undefined;
    const deadline = setTimeout(() => {
      refusal = '克隆超过 10 分钟，已停止；已下载内容保留。';
      cancel.abort();
    }, 600_000);
    const monitor = setInterval(() => {
      if (monitoring || !guard || signal.aborted) return;
      monitoring = true;
      void guard()
        .catch(() => {
          refusal = '账号授权或目标文件夹已变化，克隆已停止；已有内容保留。';
          cancel.abort();
        })
        .finally(() => {
          monitoring = false;
        });
    }, 1000);
    try {
      signal.throwIfAborted();
      await input.authority.revalidate();
      const folder = await target.create();
      guard = async () => {
        signal.throwIfAborted();
        await input.authority.revalidate();
        await folder.validate();
      };
      await guard();
      record.status = 'running';
      await persist();
      await this.runner.run({
        repository: input.repository,
        destination: folder.path,
        token: input.token,
        login: input.login,
        signal,
        validate: guard,
        progress: (phase, percent) => {
          if (
            record.status !== 'running' ||
            (record.phase === phase && record.phasePercent === percent)
          )
            return;
          record.phase = phase;
          record.phasePercent = percent;
          void persist().catch(() => {
            refusal = '无法保存克隆进度，操作已停止；已有内容保留。';
            cancel.abort();
          });
        }
      });
      await guard();
      record.phase = 'binding';
      record.phasePercent = null;
      await persist();
      const project = await folder.bind({
        name: input.repository.name,
        description: input.repository.description.slice(0, 12000),
        commandKey: `repository-clone:${record.id}`
      });
      record.projectId = project.id;
      await guard();
      await this.projects.setRepository(actorFor(input), project.id, project.revision, {
        provider: input.repository.provider,
        connectionId: input.authority.connectionId,
        externalId: input.repository.externalId,
        owner: input.repository.owner,
        repo: input.repository.name,
        branch: input.repository.defaultBranch
      });
      record.status = 'completed';
      record.phase = 'finished';
      record.error = null;
    } catch (error) {
      record.status = this.lifetime.signal.aborted
        ? 'interrupted'
        : signal.aborted && !refusal
          ? 'canceled'
          : 'failed';
      record.error =
        refusal ??
        (error instanceof ProjectError
          ? error.message
          : signal.aborted
            ? '克隆已停止；已下载内容保留在目标文件夹。'
            : '克隆未完成，请检查仓库、网络和目标目录；已有内容保留。');
    } finally {
      clearInterval(monitor);
      clearTimeout(deadline);
      await persist();
    }
  }
  async dispose() {
    this.lifetime.abort();
    await Promise.allSettled([...this.jobs.values()].map((job) => job.done));
  }
}

declare module '@keeco/cordis' {
  interface Context {
    localRepositoryClones: LocalRepositoryClones;
  }
}
export function createLocalRepositoryClonesPlugin(options: {
  db: SqliteDatabase;
  projects: SqliteProjects;
  folders: LocalProjectFolders;
  runner?: RepositoryCloneRunner;
}): Plugin.Object {
  return {
    name: 'keeco-repository-clones',
    provide: ['localRepositoryClones'],
    async apply(ctx: Context) {
      const clones = new LocalRepositoryClones(
        options.db,
        options.projects,
        options.folders,
        options.runner
      );
      await clones.initialize();
      ctx.effect(() => () => clones.dispose());
      ctx.provide('localRepositoryClones', clones);
    }
  };
}

function actorFor(input: RepositoryCloneStart): ProjectActor {
  return { tenantId: input.authority.tenantId, userId: input.authority.userId };
}
