import {
  requiresBindingCommitGuard,
  type ExecutionBinding,
  type SubmissionResolver
} from '@keeco/agent-runtime';

/** The original submission authority also protects an accepted installation's use. */
export type AgentBindingUseGuard = NonNullable<SubmissionResolver['withBindingCommitGuard']>;

export async function withAgentBindingUse<T>(
  binding: ExecutionBinding | null | undefined,
  guard: AgentBindingUseGuard | undefined,
  action: (effectCompleted: () => void) => Promise<T>,
  sideEffect: 'none' | 'idempotent' | 'external-unknown' = 'none',
  capabilityId?: string
): Promise<T> {
  if (!binding || !requiresBindingCommitGuard(binding, capabilityId)) return action(() => {});
  if (!guard)
    throw new Error(
      binding.agent?.storeInstallation
        ? 'installed_agent_commit_guard_unavailable'
        : 'application_source_commit_guard_unavailable'
    );
  // Callers supply the original accepted Run, never a preflight binding.
  let completed = false;
  try {
    return await guard(
      binding,
      async () => {
        const result = await action(() => {
          completed = true;
        });
        completed = true;
        return result;
      },
      { newAdmission: false, ...(capabilityId === undefined ? {} : { capabilityId }) }
    );
  } catch (cause) {
    // A post-use refusal cannot erase an already completed external action.
    // Callers mark a successful tool before post-use checks. A rolled-back tool
    // throws before that marker, so remains a normal refusal.
    if (completed && sideEffect !== 'none')
      throw Object.assign(new Error('installed_agent_use_outcome_unknown', { cause }), {
        code: 'EXTERNAL_UNKNOWN'
      });
    throw cause;
  }
}
