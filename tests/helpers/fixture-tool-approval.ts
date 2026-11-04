import type { Context } from '@keeco/cordis';
import type { ApprovalService } from '@keeco/harness/runtime/tools';

/** Explicit host grants for tools exercised by an isolated pipeline fixture. */
export function approveFixtureTools(ctx: Context, ...names: string[]) {
  const approval: ApprovalService = {
    check: async (execution) =>
      names.includes(execution.name)
        ? { kind: 'allow' }
        : { kind: 'deny', reason: 'Tool outside fixture grant' },
    request: async () => 'rejected'
  };
  ctx.provide('approval', approval);
}
