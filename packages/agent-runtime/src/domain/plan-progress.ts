import type { DriverState } from './driver.js';

/** These tools inspect evidence or control execution; they do not start another work phase. */
export function isPlanWorkTool(name: string): boolean {
  return ![
    'agent.plan',
    'agent.finish',
    'agent.result',
    'agent.capabilities',
    'session.evidence.read',
    'session.question',
    // Saved authoring results are evidence needed to review the plan. Keep
    // this explicit: arbitrary read-only tools may still start new work.
    'agent_creator_read',
    'skill_creator_read',
    'agent_optimize_read',
    'skill_optimize_read'
  ].includes(name);
}

/** Only an explicit, valid update can acknowledge the latest work receipts. A plan read cannot. */
export function proposedPlan(state: Pick<DriverState, 'pendingTools'>): DriverState['plan'] {
  const updates = state.pendingTools.filter((tool) => tool.name === 'agent.plan');
  if (updates.length !== 1) return;
  try {
    const input: unknown = JSON.parse(updates[0]!.arguments);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    if (Object.keys(input).some((key) => key !== 'steps')) return;
    const steps = (input as { steps?: unknown }).steps;
    if (
      !Array.isArray(steps) ||
      steps.length < 1 ||
      steps.length > 50 ||
      !steps.every(
        (step) =>
          step &&
          typeof step === 'object' &&
          Object.keys(step).every((key) => ['text', 'status'].includes(key)) &&
          typeof step.text === 'string' &&
          step.text.length > 0 &&
          step.text.length <= 1000 &&
          ['pending', 'in_progress', 'completed'].includes(step.status)
      ) ||
      steps.filter((step) => step.status === 'in_progress').length > 1
    )
      return;
    return steps;
  } catch {
    return;
  }
}

export const PLAN_PROGRESS_CHECKPOINT =
  "Plan progress checkpoint: review the latest work receipts against this run's current plan before doing more work. In your next work response, include one agent.plan update: complete only verified steps and mark the next step in_progress. Work through one active step at a time; independent calls within that step may be batched. If the current step still needs work or a retry, explicitly keep it in_progress. Do not wait until the final answer to update all steps. A plan read is not an update. agent.finish may close verified remaining steps via completedStepIndexes; session.question may request missing user input. Historical plans belong to their original requests.";

/** Refusal is recorded by the normal call ledger before any business side effect. */
export function planProgressRefusal(
  state: Pick<DriverState, 'plan' | 'planReviewRequired' | 'pendingTools'>,
  tool: string
): string | null {
  if (!state.plan?.length || !isPlanWorkTool(tool)) return null;
  const update = proposedPlan(state);
  const steps = update ?? state.plan;
  if (
    (state.planReviewRequired && !update) ||
    steps.filter((step) => step.status === 'in_progress').length !== 1
  )
    return PLAN_PROGRESS_CHECKPOINT;
  return null;
}
