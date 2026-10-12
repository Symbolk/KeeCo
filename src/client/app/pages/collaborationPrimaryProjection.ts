import type {
  CollaborationApprovalHistoryView,
  CollaborationInputHistoryView,
  CollaborationRunApprovalRequestView,
  CollaborationRunInputRequestView,
  CollaborationRunInputResultView,
  CollaborationRunStepView,
  CollaborationRunUserInputView,
  CollaborationRunView
} from '@keeco/shared/api';
import {
  collaborationResultText,
  collaborationTaskReplies,
  type CollaborationTaskReply
} from './collaborationTaskDelivery';

/**
 * Primary projection is the single authority for what a collaboration run may
 * show in the chat body: user publications, exactly-once published replies,
 * and human interactions. Reasoning, calls, planner envelopes and other
 * process facts are trace material and never become primary items. The
 * backend's closed transcript mapping owns fact classification; this module
 * only projects facts that mapping already publishes to the user.
 */
export type CollaborationPrimaryItemKind = 'user' | 'published_reply' | 'interaction' | 'artifact';

/** Server-owned interaction semantics (spec 6.1). Card-local draft/submitting/error states never appear here. */
export type CollaborationInteractionDisplayState =
  'pending' | 'submitted' | 'approved' | 'rejected' | 'expired' | 'cancelled';

export interface CollaborationPrimaryItemIdentity {
  id: string;
  runId?: string;
  sourceEventId: string;
  kind: CollaborationPrimaryItemKind;
}

export type CollaborationPrimaryItem =
  | (CollaborationPrimaryItemIdentity & {
      kind: 'user';
      input: CollaborationRunUserInputView;
      createdAt: string;
    })
  | (CollaborationPrimaryItemIdentity & {
      kind: 'published_reply';
      stepId: string;
      agentName?: string;
      content: string;
      /** Original publication time used for display and timeline ordering. */
      createdAt: string;
      /** True when this reply is the run's accepted delivery, not only a step output. */
      result: boolean;
      /** Snapshot version time used only to reconcile settled reply revisions. */
      settledAt?: string;
    })
  | (CollaborationPrimaryItemIdentity & {
      kind: 'interaction';
      interactionKind: 'input' | 'approval';
      interactionId: string;
      state: CollaborationInteractionDisplayState;
      /** Present while the durable wait is still pending. */
      request?: CollaborationRunInputRequestView | CollaborationRunApprovalRequestView;
      /** Present for settled input history projected by the backend. */
      history?: CollaborationInputHistoryView;
      /** Present for settled approval history projected by the backend. */
      decision?: CollaborationApprovalHistoryView;
      /** Present for completed information collection. */
      result?: CollaborationRunInputResultView;
      createdAt: string;
    });

const RESOLVED_INTERACTION_STATES: ReadonlySet<CollaborationInteractionDisplayState> = new Set([
  'submitted',
  'approved',
  'rejected',
  'expired',
  'cancelled'
]);

/** Go timestamps keep nanoseconds; Date.parse truncates to milliseconds. */
export function compareCollaborationTimestamps(left: string, right: string): number {
  const millis = (value: string) => {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const fraction = (value: string) =>
    Number((value.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/u)?.[1] ?? '').padEnd(9, '0').slice(3, 9));
  return millis(left) - millis(right) || fraction(left) - fraction(right);
}

function stepSettledAt(step: CollaborationRunStepView, run: CollaborationRunView): string {
  const times = (step.agentLoop?.turns ?? [])
    .flatMap((turn) => turn.steps.map((activity) => activity.completedAt))
    .filter((value): value is string => Boolean(value))
    .sort(compareCollaborationTimestamps);
  return times.at(-1) ?? run.updatedAt;
}

/**
 * Delivery replies with their true author. A run can accept a delegate's
 * output verbatim; the reply keeps that author instead of manufacturing a
 * second Host publication at settlement.
 */
export function attributedCollaborationTaskReplies(
  run: CollaborationRunView
): CollaborationTaskReply[] {
  return collaborationTaskReplies(run).map((reply) => {
    if (reply.stepId) return reply;
    const hostText = (run.planningOutputDeltas ?? [])
      .filter((delta) => delta.kind === 'message')
      .map((delta) => delta.text)
      .join('')
      .trim();
    if (hostText.endsWith(reply.content)) return reply;
    const author = run.steps.findLast(
      (step) =>
        step.status === 'succeeded' && collaborationResultText(step.output) === reply.content
    );
    return author ? { ...reply, stepId: author.id } : reply;
  });
}

function formInteractionId(input: CollaborationRunUserInputView): string {
  const prefix = 'host-input-answer:';
  return input.id.startsWith(prefix) ? input.id.slice(prefix.length) : input.id;
}

/**
 * Prose an author has actually published to the user before settlement.
 * Host `answer` deltas are the planner's private delegation envelope and are
 * never prose; delegate `answer` deltas, like native Host `message` deltas,
 * are actual published text.
 */
function streamedPublication(
  run: CollaborationRunView,
  stepId: string
): { text: string; agentName?: string; createdAt: string } | undefined {
  const step = stepId ? run.steps.find((item) => item.id === stepId) : undefined;
  if (stepId && !step) return undefined;
  const deltas = [...(step ? (step.outputDeltas ?? []) : (run.planningOutputDeltas ?? []))];
  const publishedKinds = step ? ['message', 'answer'] : ['message'];
  const relevant = deltas
    .filter((delta) => publishedKinds.includes(delta.kind) && delta.text)
    .sort((left, right) => left.turn - right.turn || left.sequence - right.sequence);
  const text = relevant
    .map((delta) => delta.text)
    .join('')
    .trim();
  if (!text) return undefined;
  const last = relevant.at(-1)!;
  return {
    text,
    agentName: step?.agentName,
    createdAt: last.createdAt || run.updatedAt
  };
}

/** The streamed text and the settled content are one publication when either extends the other. */
function samePublication(streamed: string, settled: string): boolean {
  return settled.startsWith(streamed) || streamed.startsWith(settled);
}

function publishedReplyItems(run: CollaborationRunView): CollaborationPrimaryItem[] {
  const settled = attributedCollaborationTaskReplies(run);
  const items: CollaborationPrimaryItem[] = settled.map((reply, index) => {
    const step = run.steps.find((item) => item.id === reply.stepId);
    // Settlement finalizes text the author already began publishing. The item
    // keeps its streamed publication time so a user who spoke mid-stream is
    // never jumped by the settlement snapshot.
    const streamed = streamedPublication(run, reply.stepId || '');
    return {
      kind: 'published_reply' as const,
      // An author delivers at most one reply, so the author identity is a
      // stable primary key across streaming, settlement and history snapshots.
      id: `reply:${reply.stepId || 'host'}`,
      runId: run.runId,
      sourceEventId: reply.stepId ? `delivery:${reply.stepId}` : `result:${run.runId}:${index}`,
      stepId: reply.stepId || '',
      agentName: step?.agentName || reply.agentName,
      content: reply.content,
      createdAt:
        streamed && samePublication(streamed.text, reply.content)
          ? streamed.createdAt
          : step
            ? stepSettledAt(step, run)
            : run.updatedAt,
      result: Boolean(reply.stepId) || collaborationResultText(run.result) === reply.content,
      settledAt: step ? stepSettledAt(step, run) : run.updatedAt
    };
  });
  const settledAuthors = new Set(
    items
      .filter(
        (item): item is Extract<CollaborationPrimaryItem, { kind: 'published_reply' }> =>
          item.kind === 'published_reply'
      )
      .map((item) => item.stepId)
  );
  // A run still streaming publishes its live prose under the same identity
  // settlement will finalize, so a snapshot swap never duplicates the reply.
  for (const author of ['', ...run.steps.map((step) => step.id)]) {
    if (settledAuthors.has(author)) continue;
    const streamed = streamedPublication(run, author);
    if (!streamed) continue;
    items.push({
      kind: 'published_reply',
      id: `reply:${author || 'host'}`,
      runId: run.runId,
      sourceEventId: author ? `stream:${author}` : `stream:host`,
      stepId: author,
      agentName: streamed.agentName,
      content: streamed.text,
      createdAt: streamed.createdAt,
      result: false
    });
  }
  return items;
}

function interactionItems(run: CollaborationRunView): CollaborationPrimaryItem[] {
  const items = new Map<string, CollaborationPrimaryItem & { kind: 'interaction' }>();
  const put = (item: CollaborationPrimaryItem & { kind: 'interaction' }) => {
    items.set(item.interactionId, item);
  };

  // Completed information collection first: a resolved receipt outranks a
  // stale pending projection of the same durable wait.
  const answered = new Set<string>();
  for (const result of run.inputResults ?? []) {
    answered.add(result.interactionId);
    put({
      kind: 'interaction',
      id: result.interactionId,
      runId: run.runId,
      sourceEventId: result.interactionId,
      interactionKind: 'input',
      interactionId: result.interactionId,
      state: 'submitted',
      result,
      createdAt: result.requestedAt || run.updatedAt
    });
  }
  // Backend interaction history carries settled receipts for both surfaces.
  // It wins over anything above and blocks stale pendings below.
  for (const history of run.inputHistory ?? []) {
    answered.add(history.interactionId);
    put({
      kind: 'interaction',
      id: history.interactionId,
      runId: run.runId,
      sourceEventId: history.interactionId,
      interactionKind: 'input',
      interactionId: history.interactionId,
      state: history.state,
      history,
      createdAt: history.answeredAt || history.requestedAt || run.updatedAt
    });
  }
  for (const decision of run.approvalHistory ?? []) {
    answered.add(decision.interactionId);
    put({
      kind: 'interaction',
      id: decision.interactionId,
      runId: run.runId,
      sourceEventId: decision.interactionId,
      interactionKind: 'approval',
      interactionId: decision.interactionId,
      state: decision.status,
      decision,
      createdAt: decision.decidedAt || run.updatedAt
    });
  }
  // Human-help compatibility: form inputs are answers to an earlier ask and
  // keep showing as collected cards when no receipt projection exists yet.
  for (const input of run.userInputs ?? []) {
    if (input.source !== 'form') continue;
    const interactionId = formInteractionId(input);
    if (answered.has(interactionId)) continue;
    answered.add(interactionId);
    put({
      kind: 'interaction',
      id: interactionId,
      runId: run.runId,
      sourceEventId: input.id,
      interactionKind: 'input',
      interactionId,
      state: 'submitted',
      result: {
        interactionId,
        prompt: '',
        answer: input.content,
        requestedAt: input.createdAt,
        completedAt: input.createdAt
      },
      createdAt: input.createdAt
    });
  }
  // Historical query data can still contain the last pending question. Keep
  // settled receipts above, but a terminal run has no actionable interactions.
  if (run.presentation.lifecycle === 'terminal') return [...items.values()];
  for (const request of run.inputRequests ?? []) {
    if (answered.has(request.interactionId)) continue;
    put({
      kind: 'interaction',
      id: request.interactionId,
      runId: run.runId,
      sourceEventId: request.interactionId,
      interactionKind: 'input',
      interactionId: request.interactionId,
      state: 'pending',
      request,
      createdAt: request.requestedAt || run.updatedAt
    });
  }
  if (run.approvalRequest && !answered.has(run.approvalRequest.interactionId)) {
    const request = run.approvalRequest;
    put({
      kind: 'interaction',
      id: request.interactionId,
      runId: run.runId,
      sourceEventId: request.interactionId,
      interactionKind: 'approval',
      interactionId: request.interactionId,
      state: 'pending',
      request,
      createdAt: run.updatedAt
    });
  }
  return [...items.values()];
}

/** Project one run into the ordered chat-body items the product spec allows. */
export function collaborationPrimaryItems(run: CollaborationRunView): CollaborationPrimaryItem[] {
  const items: CollaborationPrimaryItem[] = [
    ...(run.userInputs ?? [])
      .filter((input) => input.source !== 'form')
      .map((input) => ({
        kind: 'user' as const,
        id: input.id,
        runId: run.runId,
        sourceEventId: input.id,
        input,
        createdAt: input.createdAt
      })),
    ...publishedReplyItems(run),
    ...interactionItems(run)
  ];
  return items.sort(
    (left, right) =>
      compareCollaborationTimestamps(left.createdAt, right.createdAt) ||
      left.id.localeCompare(right.id)
  );
}

/**
 * Merge reordered or replayed projections of the same run. Identity comes
 * from durable facts, so a duplicate event never adds an item; a resolved
 * interaction is never reset to pending by an older snapshot; a settled
 * reply replaces its streamed form without duplicating it.
 */
export function mergeCollaborationPrimaryItems(
  previous: CollaborationPrimaryItem[],
  current: CollaborationPrimaryItem[]
): CollaborationPrimaryItem[] {
  const merged = new Map<string, CollaborationPrimaryItem>();
  for (const item of previous) merged.set(item.id, item);
  for (const item of current) {
    const existing = merged.get(item.id);
    merged.set(item.id, existing ? resolvePrimaryItemVersion(existing, item) : item);
  }
  return [...merged.values()].sort(
    (left, right) =>
      compareCollaborationTimestamps(left.createdAt, right.createdAt) ||
      left.id.localeCompare(right.id)
  );
}

function resolvePrimaryItemVersion(
  older: CollaborationPrimaryItem,
  newer: CollaborationPrimaryItem
): CollaborationPrimaryItem {
  if (older.kind !== newer.kind) return newer;
  if (older.kind === 'interaction' && newer.kind === 'interaction') {
    const olderResolved = RESOLVED_INTERACTION_STATES.has(older.state);
    const newerResolved = RESOLVED_INTERACTION_STATES.has(newer.state);
    if (olderResolved && !newerResolved) return older;
    if (!olderResolved && newerResolved) return newer;
    return compareCollaborationTimestamps(older.createdAt, newer.createdAt) > 0 ? older : newer;
  }
  if (older.kind === 'published_reply' && newer.kind === 'published_reply') {
    // A settled delivery is authoritative even when its correction is shorter
    // than the earlier stream or an old streaming snapshot arrives afterward.
    if (older.result !== newer.result) return older.result ? older : newer;
    if (older.result) {
      const olderSettledAt = older.settledAt || older.createdAt;
      const newerSettledAt = newer.settledAt || newer.createdAt;
      return compareCollaborationTimestamps(olderSettledAt, newerSettledAt) > 0 ? older : newer;
    }
    if (older.content === newer.content) return older;
    // Streaming snapshots can accumulate chunks without a durable settlement
    // revision, so retain their existing longest-content compatibility.
    return newer.content.length >= older.content.length ? newer : older;
  }
  return newer;
}
