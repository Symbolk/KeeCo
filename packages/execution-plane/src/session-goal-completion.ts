import {
  historyContentDigest,
  legacyToolEvidence,
  nativeToolEvidence,
  type RunToolEvidence
} from '@keeco/agent-runtime';
import { sessionGoalCompletionReportSchema, type SessionGoalCompletion } from '@keeco/contracts';
import {
  effectiveRole,
  roleAllows,
  readingPositionOf,
  goalCompletionEvidence,
  type SessionStore,
  type SessionGoalStore,
  type SessionAdmissionStore
} from '@keeco/plugins/builtin/sessions';
import type { RunFacts } from './session-advance.js';

/** Converge a committed finish receipt, before input settlement removes the
 * scheduler's recovery work. A successful turn alone never completes a goal. */
export async function reconcileSessionGoalCompletion(options: {
  store: SessionStore;
  goals: SessionGoalStore;
  admission: SessionAdmissionStore;
  scope: { tenantId: string };
  sessionId: string;
  run: RunFacts;
  now: Date;
}): Promise<void> {
  const { store, goals, admission, scope, sessionId, run, now } = options;
  if (run.status !== 'succeeded' || run.runRole === 'child' || !run.answeringInputSeq) return;
  const [input] = await admission.listInputs(scope, sessionId, {
    afterSeq: run.answeringInputSeq - 1,
    limit: 1
  });
  const claim = input?.claim as { claimedByRun?: unknown } | undefined;
  const fence = (
    input?.authorityCeiling as
      | {
          goalContinuation?: {
            goalId?: string;
            wake?: number;
            revision?: number;
            controlRevision?: number;
            policyRevision?: number;
          };
        }
      | undefined
  )?.goalContinuation;
  if (
    !input ||
    input.inputSeq !== run.answeringInputSeq ||
    input.kind !== 'advance' ||
    input.actorType !== 'service' ||
    input.actorId !== 'goal-continuation' ||
    claim?.claimedByRun !== run.runId ||
    !fence?.goalId
  )
    return;
  const goal = await goals.getGoal(scope, sessionId, fence.goalId);
  if (!goal?.authorization || !['active', 'budget_exhausted'].includes(goal.status)) return;
  const session = await store.getSession(scope, sessionId);
  if (
    !session ||
    session.lifecycle !== 'open' ||
    session.dispatchPaused ||
    session.stopEpoch !== goal.stopEpoch ||
    session.controlRevision !== fence.controlRevision ||
    session.policyRevision !== fence.policyRevision ||
    session.nextInputSeq !== input.inputSeq + 1
  )
    return;
  const members = await store.listMemberships(scope, sessionId);
  const owner = goal.authorization.principalId;
  const role = effectiveRole(members, 'human', owner);
  const position = readingPositionOf(session, members, 'human', owner);
  if (
    !role ||
    !roleAllows(role, 'input.submit') ||
    !position ||
    position.historyFromInputSeq > goal.authorization.sourceInputSeq
  )
    return;
  // Admission can run before the woken event commits. Never let completion
  // overtake that transaction or consume another wake's report.
  let woke = false;
  let afterSeq = -1;
  for (;;) {
    const batch = await store.listEvents(scope, sessionId, { afterSeq, limit: 200 });
    woke ||= batch.events.some((event) => {
      const payload = event.payload as { goalId?: string; inputId?: string; wake?: number } | null;
      return (
        event.type === 'goal.woken' &&
        payload?.goalId === goal.id &&
        payload.inputId === input.id &&
        payload.wake === fence.wake
      );
    });
    if (woke || batch.events.length < 200) break;
    afterSeq = batch.lastSeq;
  }
  if (!woke) throw new Error('goal_wake_receipt_pending');
  const receipts = new Map<string, RunToolEvidence>();
  const finishes: { callId: string; value: unknown; at: string }[] = [];
  for (const call of run.calls ?? []) {
    if (call.kind !== 'tool' || call.status !== 'succeeded') continue;
    receipts.set(call.id, legacyToolEvidence(call));
    if (call.capabilityId === 'agent.finish')
      finishes.push({ callId: call.id, value: call.result, at: call.updatedAt.toISOString() });
  }
  for (const call of run.nativeCalls ?? []) {
    if (
      call.kind !== 'tool' ||
      call.dispatchState !== 'completed' ||
      call.receipt?.outcome !== 'succeeded'
    )
      continue;
    const value = (call.receipt.result as { value?: unknown } | undefined)?.value;
    const evidence = nativeToolEvidence({ callId: call.callId, tool: call.providerOrTool, value });
    receipts.set(call.callId, evidence);
    if (call.providerOrTool === 'agent.finish' && call.receiptRecordedAt)
      finishes.push({ callId: call.callId, value, at: call.receiptRecordedAt });
  }
  // The last finalization is authoritative; never fish an earlier success out
  // of a run that subsequently changed its conclusion.
  const finish = finishes.sort((a, b) => b.at.localeCompare(a.at))[0];
  const value = finish?.value as {
    status?: string;
    goalCompletion?: { report?: unknown; evidence?: unknown };
  } | null;
  if (!finish || value?.status !== 'completed') return;
  const parsed = sessionGoalCompletionReportSchema.safeParse(value.goalCompletion?.report);
  if (!parsed.success || parsed.data.objective !== goal.objective) return;
  let evidence;
  try {
    evidence = await goalCompletionEvidence(
      parsed.data,
      async (id) => receipts.get(id) ?? receipts.get(`tool:${id}`) ?? null
    );
  } catch {
    return;
  }
  if (JSON.stringify(evidence) !== JSON.stringify(value.goalCompletion?.evidence)) return;
  const completion: SessionGoalCompletion = {
    kind: 'agent_reported',
    runId: run.runId,
    inputId: input.id,
    finishCallId: finish.callId,
    reportedAt: finish.at,
    objectiveDigest: historyContentDigest(goal.objective),
    report: parsed.data,
    evidence
  };
  const eventId = `goal:${goal.id}:completed:${run.runId}:${finish.callId}`;
  await goals.updateGoal(scope, sessionId, goal.id, {
    expectedRevision: goal.revision,
    status: 'complete',
    nextWake: null,
    attention: null,
    completion,
    now,
    sessionFence: {
      controlRevision: session.controlRevision,
      policyRevision: session.policyRevision,
      stopEpoch: session.stopEpoch,
      nextInputSeq: session.nextInputSeq
    },
    event: {
      eventId,
      type: 'goal.updated',
      source: { kind: 'run', id: run.runId, eventId },
      actor: { type: 'service', id: 'goal-continuation' },
      itemId: `goal:${goal.id}`,
      payload: {
        goalId: goal.id,
        status: 'complete',
        completion,
        attention: null,
        sourceInputSeq: goal.authorization.sourceInputSeq
      },
      occurredAt: now
    }
  });
}
