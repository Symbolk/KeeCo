import { z } from 'zod';
import type { RunRecord } from '@keeco/agent-runtime';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';
import { projectGitWorkbenchTools, type ProjectGitWorkbenchPort } from './git-workbench-tools.js';

/**
 * Project-scoped reads and git operations. Every call re-resolves the trusted
 * session context and then delegates to the host-owned project access and
 * Git ports; the module never imports the execution plane.
 */

export interface ProjectCall {
  actor: { tenantId: string; userId: string };
  sessionId: string;
  signal?: AbortSignal;
}

export interface ProjectToolsPort {
  readMaterial(
    input: ProjectCall & { materialId: string; offset: number }
  ): Promise<Record<string, unknown>>;
  searchSessions(
    input: ProjectCall & { query: string; limit: number }
  ): Promise<Record<string, unknown>>;
}

export interface ProjectGitToolsPort {
  gitWorkbench?: ProjectGitWorkbenchPort;
  gitStatus(input: ProjectCall): Promise<Record<string, unknown>>;
  gitDiff(
    input: ProjectCall & { path?: string; staged?: boolean }
  ): Promise<Record<string, unknown>>;
  gitLog(input: ProjectCall & { limit?: number; path?: string }): Promise<unknown>;
  gitCommit(input: ProjectCall & { message: string; paths: string[] }): Promise<unknown>;
}

export interface ProjectToolHost {
  projects?: ProjectToolsPort;
}

export interface ProjectGitToolHost {
  projectGit?: ProjectGitToolsPort;
}

/** `project.material.read` and `project.sessions.search`. */
export function projectContextTools(
  resolve: () => ProjectToolHost | null
): BuiltinToolContribution[] {
  const port = (run: RunRecord, dispatch?: { readonly callId: string }) => {
    const ctx = sessionToolContext(run, dispatch);
    const host = resolve();
    if (!host) throw new Error('session_tool_context_required');
    if (!host.projects) throw new Error('project_tools_unavailable');
    return { ctx, projects: host.projects };
  };
  return [
    {
      id: 'project.material.read',
      activity: 'resourceRead',
      description:
        "Read one material explicitly added to this session's project. The pinned version is returned; a revised or deleted source is reported as such, never silently substituted. Text is paginated; binary office documents return metadata only.",
      schema: z.strictObject({
        materialId: z.string().min(1).max(200),
        offset: z.number().int().min(0).max(64_000_000).optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, projects } = port(run, dispatch);
        return projects.readMaterial({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          materialId: input['materialId'] as string,
          offset: (input['offset'] as number | undefined) ?? 0,
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.sessions.search',
      activity: 'resourceRead',
      description:
        "Search the user's other sessions linked to this session's project for a phrase, returning locatable excerpts with session and item ids. Use it when project history is relevant; current-session history is already in context.",
      schema: z.strictObject({
        query: z.string().trim().min(2).max(200),
        limit: z.number().int().min(1).max(20).optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, projects } = port(run, dispatch);
        return projects.searchSessions({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          query: input['query'] as string,
          limit: (input['limit'] as number | undefined) ?? 10,
          ...(signal ? { signal } : {})
        });
      }
    }
  ];
}

/** Git reads, compatibility commit and revision-bound workspace operations. */
export function projectGitTools(
  resolve: () => ProjectGitToolHost | null
): BuiltinToolContribution[] {
  const port = (run: RunRecord, dispatch?: { readonly callId: string }) => {
    const ctx = sessionToolContext(run, dispatch);
    const host = resolve();
    if (!host) throw new Error('session_tool_context_required');
    if (!host.projectGit) throw new Error('project_git_tools_unavailable');
    return { ctx, git: host.projectGit };
  };
  return [
    ...projectGitWorkbenchTools(() => resolve()?.projectGit?.gitWorkbench ?? null),
    {
      id: 'project.git.status',
      activity: 'resourceRead',
      description:
        'Show the git status of the current session project workspace: branch, dirty file count and bounded porcelain entries. The host resolves the authorized project directory; this operation does not modify files.',
      sideEffect: 'none',
      schema: z.strictObject({}),
      async run(input, run, signal, dispatch) {
        const { ctx, git } = port(run, dispatch);
        return git.gitStatus({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.git.diff',
      activity: 'resourceRead',
      description:
        'Show a unified diff of the project workspace, optionally for one path or staged-only. Output is bounded with an honest truncation flag. Local directory projects return unstaged changes by default and staged changes when staged=true.',
      sideEffect: 'none',
      schema: z.strictObject({
        path: z.string().min(1).max(512).optional(),
        staged: z.boolean().optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, git } = port(run, dispatch);
        return git.gitDiff({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          ...(input['path'] ? { path: input['path'] as string } : {}),
          staged: (input['staged'] as boolean | undefined) ?? false,
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.git.log',
      activity: 'resourceRead',
      description:
        'Read back recent commit history of the project workspace (oneline entries, newest first), optionally scoped to one path.',
      sideEffect: 'none',
      schema: z.strictObject({
        limit: z.number().int().min(1).max(50).optional(),
        path: z.string().min(1).max(512).optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, git } = port(run, dispatch);
        return {
          ...((await git.gitLog({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            limit: (input['limit'] as number | undefined) ?? 20,
            ...(input['path'] ? { path: input['path'] as string } : {}),
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    },
    {
      id: 'project.git.commit',
      description:
        'Stage explicit paths and commit them in the project workspace. Only the named paths are staged — other dirty files stay untouched. Returns the commit id plus before/after dirty counts. Push and remotes are out of scope.',
      sideEffect: 'external-unknown',
      schema: z.strictObject({
        message: z.string().trim().min(1).max(500),
        paths: z.array(z.string().min(1).max(512)).min(1).max(100)
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, git } = port(run, dispatch);
        return {
          ...((await git.gitCommit({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            message: input['message'] as string,
            paths: input['paths'] as string[],
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    }
  ];
}
