import type { Pool } from 'pg';
import { projectFilePathSchema } from '@keeco/contracts';
import type { ProjectGitWorkbenchPort } from '@keeco/plugins/builtin/projects';
import {
  ProjectWorkspaceManager,
  type CommandOutcome,
  type ProjectWorkspaceManagerOptions,
  type WorkspaceSyncReport
} from './project-workspace.js';

/**
 * Session-domain process and git tools (work packages 3–4). Every call
 * re-resolves the session's owned project and delegates to the workspace
 * manager, so a command sees the database-authoritative tree and its side
 * effects flow back through the same per-path version CAS as the file tools.
 * Absent from NativeSessionCapabilities these tools fail closed.
 */

type Actor = { tenantId: string; userId: string };

export interface ProjectProcessCall {
  actor: Actor;
  sessionId: string;
  signal?: AbortSignal;
}

export interface ProjectProcessToolsAccess {
  gitWorkbench: ProjectGitWorkbenchPort;
  run(
    input: ProjectProcessCall & { command: string[]; cwd?: string; timeoutMs?: number }
  ): Promise<ReturnType<typeof outcomeJson>>;
  gitStatus(input: ProjectProcessCall): Promise<Record<string, unknown>>;
  gitDiff(
    input: ProjectProcessCall & { path?: string; staged?: boolean }
  ): Promise<Record<string, unknown>>;
  gitLog(input: ProjectProcessCall & { limit?: number; path?: string }): Promise<{
    ok: boolean;
    exitCode: number | null;
    entries: string[];
    stderr: CommandOutcome['stderr'];
  }>;
  gitCommit(
    input: ProjectProcessCall & { message: string; paths: string[] }
  ): ReturnType<ProjectWorkspaceManager['gitCommit']>;
}

function outcomeJson(outcome: CommandOutcome, sync: WorkspaceSyncReport) {
  return {
    command: outcome.argv.join(' '),
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    timedOut: outcome.timedOut,
    canceled: outcome.canceled,
    durationMs: outcome.durationMs,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    workspace: {
      changedFiles: sync.changed,
      createdFiles: sync.created,
      removedFiles: sync.removed,
      createdDirectories: sync.createdDirectories,
      removedDirectories: sync.removedDirectories,
      conflicts: sync.conflicts,
      skippedOversized: sync.skippedOversized,
      skippedInvalid: sync.skippedInvalid,
      rejected: sync.rejected,
      ignoredNewEntries: sync.ignoredNew,
      scanTruncated: sync.scanTruncated
    }
  };
}

/** Valid explicit stage paths — directories allowed, '.' and traversal never. */
export function validStagePaths(paths: string[]): string[] | null {
  if (paths.length === 0 || paths.length > 100) return null;
  for (const target of paths) {
    if (target === '.' || target === '..' || target.includes('..')) return null;
    if (target.includes('\\') || target.startsWith('/')) return null;
    if (!projectFilePathSchema.safeParse(target).success) return null;
  }
  return paths;
}

export function createProjectProcessToolsAccess(
  pool: Pool,
  options: ProjectWorkspaceManagerOptions
): ProjectProcessToolsAccess {
  const manager = new ProjectWorkspaceManager(pool, options);
  return {
    gitWorkbench: {
      async review(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        switch (input.view) {
          case 'index':
            return manager.gitIndexReview(input.actor, projectId, input.signal);
          case 'commit':
            return manager.gitCommitPreview(input.actor, projectId, input.signal);
          case 'branches':
            return manager.gitBranches(input.actor, projectId, input.signal);
          case 'operation':
            return manager.gitOperationReview(input.actor, projectId, input.signal);
          case 'conflict':
            return manager.gitConflict(input.actor, projectId, input.path, input.signal);
        }
      },
      async updateIndex(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        return manager.gitIndexUpdate(input.actor, projectId, input, input.signal);
      },
      async commitStaged(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        return manager.gitCommitStaged(input.actor, projectId, input, input.signal);
      },
      async changeBranch(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        return manager.gitBranchChange(input.actor, projectId, input, input.signal);
      },
      async resolveConflict(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        return manager.gitResolveConflict(input.actor, projectId, input, input.signal);
      },
      async operate(input) {
        const { projectId } = await manager.resolveOwnedProject(input.actor, input.sessionId);
        return manager.gitOperate(input.actor, projectId, input, input.signal);
      }
    },
    async run(input) {
      const project = await manager.resolveOwnedProject(input.actor, input.sessionId);
      const { value, sync } = await manager.withWorkspace(
        input.actor,
        project.projectId,
        async (session) =>
          session.runCommand(input.command, {
            ...(input.cwd ? { cwd: input.cwd } : {}),
            ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
            ...(input.signal ? { signal: input.signal } : {})
          }),
        input.signal
      );
      return outcomeJson(value, sync);
    },

    async gitStatus(input) {
      const project = await manager.resolveOwnedProject(input.actor, input.sessionId);
      const status = await manager.gitStatus(input.actor, project.projectId, input.signal);
      return {
        ok: status.exitCode === 0,
        ...status
      };
    },

    async gitDiff(input) {
      const project = await manager.resolveOwnedProject(input.actor, input.sessionId);
      if (input.path && !projectFilePathSchema.safeParse(input.path).success)
        throw new Error('project_git_invalid_path: 无效的路径。');
      const diff = await manager.gitDiff(input.actor, project.projectId, {
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.path ? { path: input.path } : {}),
        ...(input.staged !== undefined ? { staged: input.staged } : {})
      });
      return {
        ok: diff.exitCode === 0,
        exitCode: diff.exitCode,
        patch: diff.stdout.text,
        truncated: diff.stdout.truncated,
        totalBytes: diff.stdout.totalBytes,
        stderr: diff.stderr
      };
    },

    async gitLog(input) {
      const project = await manager.resolveOwnedProject(input.actor, input.sessionId);
      if (input.path && !projectFilePathSchema.safeParse(input.path).success)
        throw new Error('project_git_invalid_path: 无效的路径。');
      const log = await manager.gitLog(input.actor, project.projectId, {
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.path ? { path: input.path } : {})
      });
      return {
        ok: log.exitCode === 0,
        exitCode: log.exitCode,
        entries: log.stdout.text
          .split('\n')
          .filter((line) => line.trim().length > 0)
          .slice(0, Math.min(Math.max(input.limit ?? 20, 1), 50)),
        stderr: log.stderr
      };
    },

    async gitCommit(input) {
      const paths = validStagePaths(input.paths);
      if (!paths)
        throw new Error('project_git_invalid_paths: 需要显式路径（1–100 个，不含 . 或 ..）。');
      const message = input.message.trim();
      if (message.length < 1 || message.length > 500)
        throw new Error('project_git_invalid_message: 提交说明需要 1–500 字符。');
      const project = await manager.resolveOwnedProject(input.actor, input.sessionId);
      return manager.gitCommit(input.actor, project.projectId, { message, paths }, input.signal);
    }
  };
}
