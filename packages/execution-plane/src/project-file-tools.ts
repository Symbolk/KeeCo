import type {
  ProjectApplicationGuard,
  ProjectApplicationPermission
} from '@keeco/plugins/builtin/projects';
import type { Pool } from 'pg';
import type { NativeToolDispatchReference } from '@keeco/contracts';
import { withWebProjectFileWrite } from './web-application-call.js';
import {
  PgProjectFiles,
  ProjectError,
  ownedSessionProjectFile
} from '@keeco/plugins/builtin/sessions';

/** Result shapes derived from the store itself so both sides of the access
 * interface share one resolution of the contracts types. */
type ProjectFileReadResult = Awaited<ReturnType<PgProjectFiles['read']>>;
type ProjectFileEditResult = Awaited<ReturnType<PgProjectFiles['edit']>>;
type ProjectFileViewResult = Awaited<ReturnType<PgProjectFiles['remove']>>;

/**
 * Session-domain project file tools: every call re-resolves the session's
 * owned project — there is no cached workspace handle and no cross-session
 * access. Absent from NativeSessionCapabilities the tools fail closed.
 */
export interface ProjectFileToolsAccess {
  list(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    prefix?: string;
    signal?: AbortSignal;
  }): Promise<Record<string, unknown>>;
  read(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    path: string;
    offset: number;
    expectedVersion?: number;
    signal?: AbortSignal;
  }): Promise<ProjectFileReadResult>;
  search(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    query: string;
    prefix?: string;
    limit: number;
    signal?: AbortSignal;
  }): Promise<Record<string, unknown>>;
  write(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    path: string;
    content: string;
    native?: NativeToolDispatchReference;
    expectedVersion: number;
    signal?: AbortSignal;
  }): Promise<Record<string, unknown>>;
  edit(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    path: string;
    oldString: string;
    newString: string;
    expectedVersion: number;
    replaceAll: boolean;
    signal?: AbortSignal;
  }): Promise<ProjectFileEditResult>;
  remove(input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    path: string;
    expectedVersion: number;
    signal?: AbortSignal;
  }): Promise<ProjectFileViewResult>;
  observe(input: {
    actor: FileActor;
    sessionId: string;
    signal?: AbortSignal;
    path: string;
  }): Promise<Awaited<ReturnType<PgProjectFiles['observeNode']>>>;
  mkdir(input: {
    actor: FileActor;
    sessionId: string;
    signal?: AbortSignal;
    path: string;
  }): Promise<Awaited<ReturnType<PgProjectFiles['createDirectory']>>>;
  move(input: {
    actor: FileActor;
    sessionId: string;
    signal?: AbortSignal;
    path: string;
    destination: string;
    expectedRevision: string;
  }): Promise<Awaited<ReturnType<PgProjectFiles['move']>>>;
  copy(input: {
    actor: FileActor;
    sessionId: string;
    signal?: AbortSignal;
    path: string;
    destination: string;
    expectedRevision: string;
  }): Promise<Awaited<ReturnType<PgProjectFiles['copy']>>>;
  remove_node(input: {
    actor: FileActor;
    sessionId: string;
    signal?: AbortSignal;
    path: string;
    expectedRevision: string;
  }): Promise<Awaited<ReturnType<PgProjectFiles['removeNode']>>>;
}

type FileActor = { tenantId: string; userId: string };

/**
 * The workspace lives inside the project, not beside it: session → owned
 * project → file tree, resolved per call. Shared-session participants keep
 * their own identities and resolve nothing here.
 */
export function createProjectFileToolsAccess(
  storage:
    | Pool
    | {
        files: Pick<
          PgProjectFiles,
          | 'list'
          | 'read'
          | 'search'
          | 'write'
          | 'edit'
          | 'remove'
          | 'observeNode'
          | 'createDirectory'
          | 'move'
          | 'copy'
          | 'removeNode'
        >;
        writeBound?: (
          input: Parameters<ProjectFileToolsAccess['write']>[0] & {
            native: NativeToolDispatchReference;
          },
          projectId: string
        ) => Promise<ProjectFileViewResult>;
        target: (actor: FileActor, sessionId: string) => ReturnType<typeof ownedSessionProjectFile>;
      },
  application?: ProjectApplicationGuard
): ProjectFileToolsAccess {
  const files = 'files' in storage ? storage.files : new PgProjectFiles(storage);
  async function target(actor: FileActor, sessionId: string, signal?: AbortSignal) {
    const resolved = await ('files' in storage
      ? storage.target(actor, sessionId)
      : ownedSessionProjectFile(storage, actor, sessionId));
    signal?.throwIfAborted();
    if (!resolved) throw new Error('project_session_required');
    if ('unavailable' in resolved) throw new Error(resolved.unavailable);
    return resolved;
  }
  // Domain errors carry user-facing messages; the model gets the code plus the
  // message so a version conflict names the current version to re-read.
  async function call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProjectError)
        throw new Error(`${error.code}: ${error.message}`, { cause: error });
      throw error;
    }
  }
  const access: ProjectFileToolsAccess = {
    async list(input) {
      input.signal?.throwIfAborted();
      const { projectId } = await target(input.actor, input.sessionId, input.signal);
      const result = await call(() => files.list(input.actor, projectId, input.prefix));
      return {
        projectId,
        ...result,
        note: '目录一次列一层；子目录用它的名称作为新的 prefix 继续。truncated 为 true 时还有更多条目。'
      };
    },
    async read(input) {
      input.signal?.throwIfAborted();
      const { projectId } = await target(input.actor, input.sessionId, input.signal);
      return call(() =>
        files.read(input.actor, projectId, input.path, input.offset, input.expectedVersion)
      );
    },
    async search(input) {
      input.signal?.throwIfAborted();
      const { projectId } = await target(input.actor, input.sessionId, input.signal);
      const result = await call(() =>
        files.search(input.actor, projectId, {
          query: input.query,
          ...(input.prefix ? { prefix: input.prefix } : {}),
          ...(input.limit !== undefined ? { limit: input.limit } : {})
        })
      );
      return {
        projectId,
        ...result,
        note: '结果按文件分组、按行定位；编辑前用 project.files.read 核对原文与版本。'
      };
    },
    async write(input) {
      const save = async () => {
        input.signal?.throwIfAborted();
        const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
        if (lifecycle !== 'active')
          throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
        const file = await call(() =>
          input.native && 'files' in storage && storage.writeBound
            ? storage.writeBound({ ...input, native: input.native }, projectId)
            : files.write(input.actor, projectId, {
                path: input.path,
                content: input.content,
                expectedVersion: input.expectedVersion
              })
        );
        return {
          file,
          note: '已保存；后续修改把这个 version 作为 expectedVersion 传入，版本不符会得到明确冲突而不是覆盖。'
        };
      };
      if (input.native && !('files' in storage))
        return withWebProjectFileWrite(
          storage,
          input.native,
          input.actor,
          input.sessionId,
          {
            path: input.path,
            content: input.content,
            expectedVersion: input.expectedVersion
          },
          save
        );
      return save();
    },
    async edit(input) {
      input.signal?.throwIfAborted();
      const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
      if (lifecycle !== 'active')
        throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
      return call(() =>
        files.edit(input.actor, projectId, {
          path: input.path,
          oldString: input.oldString,
          newString: input.newString,
          expectedVersion: input.expectedVersion,
          replaceAll: input.replaceAll
        })
      );
    },
    async remove(input) {
      input.signal?.throwIfAborted();
      const { projectId } = await target(input.actor, input.sessionId, input.signal);
      return call(() =>
        files.remove(input.actor, projectId, {
          path: input.path,
          expectedVersion: input.expectedVersion
        })
      );
    },
    async observe(input) {
      input.signal?.throwIfAborted();
      const { projectId } = await target(input.actor, input.sessionId, input.signal);
      return call(() => files.observeNode(input.actor, projectId, input.path));
    },
    async mkdir(input) {
      input.signal?.throwIfAborted();
      const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
      if (lifecycle !== 'active')
        throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
      return call(() => files.createDirectory(input.actor, projectId, { path: input.path }));
    },
    async move(input) {
      input.signal?.throwIfAborted();
      const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
      if (lifecycle !== 'active')
        throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
      return call(() =>
        files.move(input.actor, projectId, {
          path: input.path,
          destination: input.destination,
          expectedRevision: input.expectedRevision
        })
      );
    },
    async copy(input) {
      input.signal?.throwIfAborted();
      const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
      if (lifecycle !== 'active')
        throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
      return call(() =>
        files.copy(input.actor, projectId, {
          path: input.path,
          destination: input.destination,
          expectedRevision: input.expectedRevision
        })
      );
    },
    async remove_node(input) {
      input.signal?.throwIfAborted();
      const { projectId, lifecycle } = await target(input.actor, input.sessionId, input.signal);
      if (lifecycle !== 'active')
        throw new Error('project_archived: 项目已归档，恢复后才能修改文件。');
      return call(() =>
        files.removeNode(input.actor, projectId, {
          path: input.path,
          expectedRevision: input.expectedRevision
        })
      );
    }
  };
  if (!application) return access;
  const protect =
    <I extends { actor: FileActor }, T>(
      permission: ProjectApplicationPermission,
      work: (input: I) => Promise<T>
    ) =>
    (input: I) =>
      application.withPermissions(input.actor, [permission], () => work(input));
  return {
    list: protect('projects.files.read', access.list),
    read: protect('projects.files.read', access.read),
    search: protect('projects.files.read', access.search),
    observe: protect('projects.files.read', access.observe),
    write: protect('projects.files.write', access.write),
    edit: protect('projects.files.write', access.edit),
    remove: protect('projects.files.write', access.remove),
    mkdir: protect('projects.files.write', access.mkdir),
    move: protect('projects.files.write', access.move),
    copy: protect('projects.files.write', access.copy),
    remove_node: protect('projects.files.write', access.remove_node)
  };
}
