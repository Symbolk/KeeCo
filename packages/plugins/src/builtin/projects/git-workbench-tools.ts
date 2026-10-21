import { z } from 'zod';
import {
  projectFilePathSchema,
  projectGitIndexUpdateSchema,
  projectGitCommitSchema,
  projectGitBranchChangeSchema,
  projectGitConflictResolveSchema,
  projectGitOperationActionSchema
} from '@keeco/contracts';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';
import type { ProjectCall } from './tools.js';

const reviewSchema = z.discriminatedUnion('view', [
  z.strictObject({ view: z.enum(['index', 'commit', 'branches', 'operation']) }),
  z.strictObject({ view: z.literal('conflict'), path: projectFilePathSchema })
]);
const reviewToolSchema = z.strictObject({
  view: z.enum(['index', 'commit', 'branches', 'operation', 'conflict']),
  path: projectFilePathSchema.optional()
});
const operationToolSchema = z.strictObject({ operation: projectGitOperationActionSchema });

export interface ProjectGitWorkbenchPort {
  review(input: ProjectCall & z.infer<typeof reviewSchema>): Promise<object>;
  updateIndex(input: ProjectCall & z.infer<typeof projectGitIndexUpdateSchema>): Promise<object>;
  commitStaged(input: ProjectCall & z.infer<typeof projectGitCommitSchema>): Promise<object>;
  changeBranch(input: ProjectCall & z.infer<typeof projectGitBranchChangeSchema>): Promise<object>;
  resolveConflict(
    input: ProjectCall & z.infer<typeof projectGitConflictResolveSchema>
  ): Promise<object>;
  operate(input: ProjectCall & z.infer<typeof projectGitOperationActionSchema>): Promise<object>;
}

/** Model and UI share the same Git owners and observation revisions. No shell fallback. */
export function projectGitWorkbenchTools(
  resolve: () => ProjectGitWorkbenchPort | null
): BuiltinToolContribution[] {
  const definitions = [
    [
      'review',
      'review',
      reviewToolSchema,
      'Read the current project Git index, staged commit preview, branches, ongoing operation, or one conflict. Returns an observation revision and actual paths, identity, or unavailable reasons. This is not permission to write. Re-read after a stale observation or uncertain result.'
    ],
    [
      'index_update',
      'updateIndex',
      projectGitIndexUpdateSchema,
      'Stage or unstage explicit paths using the exact revision from project.git.review view=index. Preserve unrelated index and working files. Never use this to discard edits or bypass an index conflict.'
    ],
    [
      'commit_staged',
      'commitStaged',
      projectGitCommitSchema,
      'Commit only the already-staged content reviewed with project.git.review view=commit. Supply that revision, the observed or user-provided author, and commit message. Does not stage, push, alter identity configuration, or bypass signing/hooks. Check the returned commit and paths.'
    ],
    [
      'branch_change',
      'changeBranch',
      projectGitBranchChangeSchema,
      'Create or switch a local branch using the revision from project.git.review view=branches. This changes working files; do not discard or stash user work. Never infer remote tracking or use force. Inspect any returned sync conflicts, rejected paths or truncation before reporting success.'
    ],
    [
      'conflict_resolve',
      'resolveConflict',
      projectGitConflictResolveSchema,
      'Mark the current saved file as resolved using the exact revision from project.git.review view=conflict. First read base/current/incoming and working content, edit with versioned file tools, then review again. acknowledgeMarkers=true requires explicit intent to retain conflict markers. Does not continue or commit the operation. Inspect sync results.'
    ],
    [
      'operation',
      'operate',
      operationToolSchema,
      'Continue or abort the ongoing Git operation reviewed with project.git.review view=operation. Use its exact revision. Continue uses the observed or user-provided author; abort requires explicit authorization to discard the listed affected paths and confirmDiscard=true. paused or unknown is not completion; inspect current operation and sync before deciding the next action. Never retry an uncertain write automatically.'
    ]
  ] as const;
  return definitions.map(([name, method, schema, description]) => ({
    id: `project.git.${name}`,
    description,
    sideEffect: name === 'review' ? 'none' : 'external-unknown',
    executionTimeoutMs: 120_000,
    schema,
    async run(input, run, signal, dispatch) {
      const ctx = sessionToolContext(run, dispatch);
      const owner = resolve();
      if (!owner) throw new Error('project_git_workbench_unavailable');
      signal?.throwIfAborted();
      const validated =
        name === 'review'
          ? reviewSchema.parse(input)
          : name === 'operation'
            ? operationToolSchema.parse(input).operation
            : schema.parse(input);
      const args = {
        ...validated,
        actor: { tenantId: ctx.scope.tenantId, userId: ctx.actor.id },
        sessionId: ctx.sessionId,
        ...(signal ? { signal } : {})
      };
      // The table keeps each method paired with its exact validated schema.
      return { ...(await (owner[method] as (input: typeof args) => Promise<object>)(args)) };
    }
  }));
}
