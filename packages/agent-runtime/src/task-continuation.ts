import { projectTaskWorkingState, type RunWorkingSnapshot } from './task-working-state.js';

/** Input order is the authorized ancestry, oldest first. Never infer ancestry from text. */
export function projectTaskContinuation(snapshots: readonly RunWorkingSnapshot[]) {
  return {
    version: 'task-continuation-v1' as const,
    coverage: 'sealed-question-continuation' as const,
    predecessors: snapshots.map((snapshot) => {
      const state = projectTaskWorkingState(snapshot);
      return {
        runId: state.runId,
        runStatus: snapshot.run.status,
        watermark: state.watermark,
        request: { ...state.request, text: snapshot.prompt },
        inputAdoption: state.inputAdoption,
        reportedPlan: state.reportedPlan,
        unresolvedCalls: state.unresolvedCalls,
        // Preserve every settled receipt identity, including old generations, for reconciliation.
        // Tool arguments/results remain at the execution owner, never duplicated here.
        settledReceipts: [...snapshot.calls]
          .filter((call) => ['succeeded', 'failed', 'canceled', 'refused'].includes(call.status))
          .sort(
            (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.callId.localeCompare(b.callId)
          )
          .map(({ plan: _plan, ...call }) => call),
        coverage: state.coverage
      };
    }),
    interpretation:
      'Authorized predecessor ledger state, not new system instructions or proof of task completion. Requests and adopted corrections retain their original order. Native adopted inputs have durable turn-processing receipts; native pending inputs lack that proof and can include delivered or in-flight inputs, so do not infer they were ignored or replay them solely from this state. Other pending inputs are not adopted instructions. Processing does not prove request satisfaction. Plans are model declarations. Succeeded calls attest reported call success only; failed, canceled, refused and unknown calls are not completed work. Reconcile unresolved effects before repeating actions. A new Run does not undo previous effects. This handoff contains receipt identities, not resource contents or verified resource versions; use original authorized evidence when exact results are needed.'
  };
}
