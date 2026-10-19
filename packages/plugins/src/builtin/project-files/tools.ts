import { z } from 'zod';
import type { RunRecord } from '@keeco/agent-runtime';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';

/**
 * Project files: the session's project workspace, exposed as a bounded,
 * versioned file tree, plus one command in its isolated container. Paths are
 * workspace-relative; every mutation carries the version last read so
 * concurrent edits surface as conflicts.
 *
 * The workspace store, the container and the git baseline remain owned by the
 * execution plane; this module owns the model-facing definitions and the
 * trusted call context. The ports are structural so no execution-plane import
 * is needed.
 */

export interface ProjectFileCall {
  actor: { tenantId: string; userId: string };
  sessionId: string;
  signal?: AbortSignal;
}

export interface ProjectFileToolsPort {
  list(input: ProjectFileCall & { prefix?: string }): Promise<Record<string, unknown>>;
  read(
    input: ProjectFileCall & { path: string; offset: number; expectedVersion?: number }
  ): Promise<unknown>;
  search(
    input: ProjectFileCall & { query: string; prefix?: string; limit: number }
  ): Promise<Record<string, unknown>>;
  write(
    input: ProjectFileCall & { path: string; content: string; expectedVersion: number }
  ): Promise<Record<string, unknown>>;
  edit(
    input: ProjectFileCall & {
      path: string;
      oldString: string;
      newString: string;
      expectedVersion: number;
      replaceAll: boolean;
    }
  ): Promise<unknown>;
  remove(input: ProjectFileCall & { path: string; expectedVersion: number }): Promise<unknown>;
}

export interface ProjectFileToolHost {
  projectFiles?: ProjectFileToolsPort;
}

export interface ProjectProcessCall {
  actor: { tenantId: string; userId: string };
  sessionId: string;
  signal?: AbortSignal;
}

export interface ProjectProcessToolsPort {
  run(
    input: ProjectProcessCall & { command: string[]; cwd?: string; timeoutMs?: number }
  ): Promise<unknown>;
}

export interface ProjectProcessToolHost {
  projectProcess?: ProjectProcessToolsPort;
}

export function projectFileNativeTools(
  resolve: () => ProjectFileToolHost | null
): BuiltinToolContribution[] {
  const port = (
    run: RunRecord,
    dispatch?: { readonly callId: string }
  ): { ctx: ReturnType<typeof sessionToolContext>; files: ProjectFileToolsPort } => {
    const ctx = sessionToolContext(run, dispatch);
    const host = resolve();
    if (!host) throw new Error('session_tool_context_required');
    if (!host.projectFiles) throw new Error('project_file_tools_unavailable');
    return { ctx, files: host.projectFiles };
  };
  return [
    {
      id: 'project.files.list',
      description:
        'List one level of the file workspace of this session\'s project: files with their version and size, plus the subdirectories implied by deeper paths. Use prefixes to walk the tree; paths are workspace-relative like "src/index.ts".',
      schema: z.strictObject({
        prefix: z.string().max(512).optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return files.list({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          ...(input['prefix'] ? { prefix: input['prefix'] as string } : {}),
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.files.read',
      description:
        "Read one file of this session's project workspace, paginated in text pages of 20000 characters. Returns the file's version and digest; pass that version as expectedVersion when editing so a concurrent change surfaces as a conflict instead of being overwritten.",
      schema: z.strictObject({
        path: z.string().min(1).max(512),
        offset: z.number().int().min(0).max(64_000_000).optional(),
        expectedVersion: z.number().int().positive().optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return {
          ...((await files.read({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            path: input['path'] as string,
            offset: (input['offset'] as number | undefined) ?? 0,
            ...(input['expectedVersion'] !== undefined
              ? { expectedVersion: input['expectedVersion'] as number }
              : {}),
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    },
    {
      id: 'project.files.search',
      description:
        'Search the project workspace files for a phrase, case-insensitive, with 1-based line and column per hit. Optionally scope to a path prefix. Use it to locate code before reading or editing.',
      schema: z.strictObject({
        query: z.string().trim().min(1).max(200),
        prefix: z.string().max(512).optional(),
        limit: z.number().int().min(1).max(50).optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return files.search({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          query: input['query'] as string,
          ...(input['prefix'] ? { prefix: input['prefix'] as string } : {}),
          limit: (input['limit'] as number | undefined) ?? 20,
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.files.write',
      description:
        "Create or overwrite a file in the project workspace with full text content. expectedVersion 0 creates (and fails if the file exists); otherwise it must equal the file's current version, so concurrent edits return a conflict instead of overwriting. Keep files under 1 MiB.",
      schema: z.strictObject({
        path: z.string().min(1).max(512),
        content: z.string().max(1_100_000),
        expectedVersion: z.number().int().nonnegative()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return files.write({
          actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
          sessionId: ctx.sessionId,
          path: input['path'] as string,
          content: input['content'] as string,
          expectedVersion: input['expectedVersion'] as number,
          ...(signal ? { signal } : {})
        });
      }
    },
    {
      id: 'project.files.edit',
      description:
        'Apply a precise string replacement to a project workspace file. oldString must occur exactly once unless replaceAll is true; include surrounding context to make it unique. expectedVersion must equal the version from your last read — a stale version is a conflict, never a silent overwrite.',
      schema: z.strictObject({
        path: z.string().min(1).max(512),
        oldString: z.string().min(1).max(262_144),
        newString: z.string().max(262_144),
        expectedVersion: z.number().int().positive(),
        replaceAll: z.boolean().optional()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return {
          ...((await files.edit({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            path: input['path'] as string,
            oldString: input['oldString'] as string,
            newString: input['newString'] as string,
            expectedVersion: input['expectedVersion'] as number,
            replaceAll: (input['replaceAll'] as boolean | undefined) ?? false,
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    },
    {
      id: 'project.files.remove',
      description:
        'Delete a file from the project workspace (tombstone; its version history keeps monotonic). expectedVersion must equal the current version. Removing an already-removed file succeeds idempotently.',
      schema: z.strictObject({
        path: z.string().min(1).max(512),
        expectedVersion: z.number().int().nonnegative()
      }),
      async run(input, run, signal, dispatch) {
        const { ctx, files } = port(run, dispatch);
        return {
          ...((await files.remove({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            path: input['path'] as string,
            expectedVersion: input['expectedVersion'] as number,
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    }
  ];
}

/**
 * `project.process.run`: one command in the session's isolated project
 * container. The container, workspace materialization and git baseline remain
 * owned by the execution plane; this module owns the model-facing operation.
 */
export function projectProcessNativeTools(
  resolve: () => ProjectProcessToolHost | null
): BuiltinToolContribution[] {
  return [
    {
      id: 'project.process.run',
      description:
        "Run a command in this session's isolated project container at /workspace. Use container executables such as node, npm, python3 or git, not host absolute paths. command is an argv array. The tree is materialized from the project database first; afterwards file changes sync back with version checks. Output has bounded head+tail capture. Nonzero exit, timeout and cancellation are reported. Network is disabled; only this project is mounted; processes cannot survive the command. Dependencies must be available in the runtime image or project.",
      sideEffect: 'external-unknown',
      schema: z.strictObject({
        command: z.array(z.string().min(1).max(2_000)).min(1).max(64),
        cwd: z.string().min(1).max(512).optional(),
        timeoutMs: z.number().int().min(1_000).max(600_000).optional()
      }),
      async run(input, run, signal, dispatch) {
        const ctx = sessionToolContext(run, dispatch);
        const host = resolve();
        if (!host) throw new Error('session_tool_context_required');
        if (!host.projectProcess) throw new Error('project_process_tools_unavailable');
        return {
          ...((await host.projectProcess.run({
            actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
            sessionId: ctx.sessionId,
            command: input['command'] as string[],
            ...(input['cwd'] ? { cwd: input['cwd'] as string } : {}),
            ...(input['timeoutMs'] !== undefined
              ? { timeoutMs: input['timeoutMs'] as number }
              : {}),
            ...(signal ? { signal } : {})
          })) as Record<string, unknown>)
        };
      }
    }
  ];
}
