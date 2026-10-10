import {
  isPlanWorkTool,
  proposedPlan,
  planProgressRefusal,
  type DriverState
} from '@keeco/agent-runtime';
import type { CallCorrelationRecord } from '@keeco/harness';

/** Read-only projection of native model batches and receipts; no private driver state crosses runs. */
export function nativePlanProgressRefusal(
  runId: string,
  calls: readonly CallCorrelationRecord[],
  tool: string
): string | null {
  if (!isPlanWorkTool(tool)) return null;
  const owned = calls.filter((call) => call.runId === runId);
  const tools = new Map(
    owned.filter((call) => call.kind === 'tool').map((call) => [call.callId, call])
  );
  const models = owned
    .filter((call) => call.kind === 'model' && call.receipt?.outcome === 'succeeded')
    .sort(
      (a, b) =>
        (a.intentRecordedAt ?? '').localeCompare(b.intentRecordedAt ?? '') ||
        a.callId.localeCompare(b.callId)
    );
  const state: Pick<DriverState, 'plan' | 'planReviewRequired' | 'pendingTools'> = {
    pendingTools: []
  };
  for (const model of models) {
    const result = model.receipt?.result as
      { toolCalls?: { id: string; name: string; arguments: string }[] } | undefined;
    state.pendingTools = (result?.toolCalls ?? []).map((call) => ({
      toolCallId: call.id,
      name: call.name,
      arguments: call.arguments
    }));
    // The latest model generated the batch now entering dispatch. Its plan
    // proposal reviews earlier work, never receipts racing within this batch.
    if (model === models.at(-1)) return planProgressRefusal(state, tool);
    let work = false;
    for (const pending of state.pendingTools) {
      const receipt = tools.get(`tool:${pending.toolCallId}`)?.receipt;
      if (!receipt) continue;
      if (isPlanWorkTool(pending.name)) work = true;
      if (pending.name !== 'agent.plan' || receipt.outcome !== 'succeeded') continue;
      const value = (receipt.result as { value?: { steps?: unknown } } | undefined)?.value;
      const plan = proposedPlan({
        pendingTools: [{ ...pending, arguments: JSON.stringify({ steps: value?.steps }) }]
      });
      if (plan) {
        state.plan = plan;
        if (proposedPlan(state)) state.planReviewRequired = false;
      }
    }
    if (state.plan?.length && work) state.planReviewRequired = true;
  }
  return null;
}
