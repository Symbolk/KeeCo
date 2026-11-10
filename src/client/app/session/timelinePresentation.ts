/** Presentation groups retain the store's order and use settlement facts, never a timer, to finish. */
import { externalAgentProfile } from '../../shared/assets/logos/coding-agents';
import {
  record,
  presentCall,
  callFamily,
  hasPendingApproval,
  callPresentationRole,
  officeArtifactReceipt
} from './callPresentation';
import {
  previewText,
  openQuestions,
  settlementAnswer,
  timelineEntries,
  type SessionViewState
} from './sessionReducer';
import type { SessionItemView } from './types';
import { isOlderArtifactVersion } from './artifactPayload';
import { decisionSummary } from '../genui/decisionPresentation';
export type TimelineEntry = ReturnType<typeof timelineEntries>[number];
export interface ProcessEntry {
  kind: 'process';
  key: string;
  entries: TimelineEntry[];
  settled: boolean;
  running: boolean;
  attention: boolean;
  outcome?: string | undefined;
  observation?: 'partial' | 'unavailable' | undefined;
  duration?: string | undefined;
  /** For background continuations, historical failures do not reopen the process. */
  currentRunId?: string | undefined;
}
/** What a running turn is doing at this moment, latest step first. */
export type LiveActivity =
  | { kind: 'approval'; item: SessionItemView }
  | { kind: 'decision'; item: SessionItemView }
  | { kind: 'question'; item: SessionItemView }
  /** A tool call whose arguments (often a whole file) are still being written. */
  | { kind: 'draft'; itemId: string }
  | { kind: 'call'; item: SessionItemView }
  | { kind: 'reply'; itemId: string }
  | { kind: 'thinking' };
/**
 * Everything the agent did in answer to one input: one author, one process,
 * one answer. Files and interactive surfaces follow the answer; settlement
 * failures stay visible after them.
 */
export interface TurnEntry {
  kind: 'turn';
  key: string;
  /** Trusted background service work, kept in the shared process disclosure. */
  background?: boolean;
  /** Recorded tool work or the steps of a background operation. */
  process?: ProcessEntry;
  /** Intermediate prose, plans and notes of a turn without tools. */
  inline: TimelineEntry[];
  answer?: TimelineEntry;
  /** Interactive surfaces and delivery manifests. */
  surfaces: TimelineEntry[];
  /** Latest version of each file produced in the turn, then file notices. */
  files: TimelineEntry[];
  notices: TimelineEntry[];
  running: boolean;
  /** The active checklist is also retained in its chronological step position. */
  plan?: TimelineEntry;
  /** Present while running. */
  live?: LiveActivity;
  /** When the user asked, else the earliest recorded time of the turn, in epoch ms. */
  startedAt?: number;
  /** The input this turn answers, when its runs recorded one. */
  inputSeq?: number;
  /** Last admitted input in this reply, including answered-question continuations. */
  throughInputSeq?: number;
  runIds?: string[];
}
export type PresentationEntry = TimelineEntry | TurnEntry;

function externalActivityProfile(payload: unknown): { name: string; avatarUrl?: string } {
  return externalAgentProfile(record(record(payload)?.externalActivity)?.provider);
}

/** Attribution comes from this run's server-verified binding, never @ text or
 * the agent currently selected for a future message. */
export function turnAgentProfile(
  turn: TurnEntry,
  items: readonly SessionItemView[]
): { name: string; avatarUrl?: string } | undefined {
  const answerRun =
    turn.answer?.kind === 'item' ? record(turn.answer.item.payload)?.runId : undefined;
  const runId = typeof answerRun === 'string' ? answerRun : turn.runIds?.at(-1);
  const answerPayload = turn.answer?.kind === 'item' ? record(turn.answer.item.payload) : undefined;
  if (record(answerPayload?.externalActivity)) return externalActivityProfile(answerPayload);
  if (!runId) return undefined;
  for (const item of items) {
    const payload = record(item.payload);
    if (payload?.runId !== runId) continue;
    if (record(payload.externalActivity)) return externalActivityProfile(payload);
    const profile = record(payload.agentProfile);
    if (
      typeof profile?.agentId === 'string' &&
      typeof profile.name === 'string' &&
      profile.name.trim()
    )
      return { name: profile.name };
  }
  return undefined;
}

export function durationLabel(start: number, end: number): string | undefined {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  const seconds = Math.round((end - start) / 1000);
  if (seconds < 1) return '不到 1 秒';
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分钟${seconds % 60 ? ` ${seconds % 60} 秒` : ''}`;
}

const TERMINAL = ['succeeded', 'failed', 'canceled', 'cancelled'];
export function timeOf(item: SessionItemView): number | undefined {
  const at = Date.parse(String(record(item.payload)?.timelineAt));
  return Number.isFinite(at) ? at : undefined;
}
const inputSeqOf = (value: unknown): string | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === 'string' && /^\d+$/.test(value)
      ? value
      : undefined;

function newestFile(entries: TimelineEntry[], candidate: TimelineEntry): TimelineEntry[] {
  if (candidate.kind !== 'item') return entries;
  const payload = record(candidate.item.payload);
  const same = entries.findIndex(
    (entry) =>
      entry.kind === 'item' &&
      entry.item.kind === 'artifact_version' &&
      record(entry.item.payload)?.resourceId === payload?.resourceId
  );
  if (same < 0 || typeof payload?.resourceId !== 'string') return [...entries, candidate];
  const current = entries[same]!;
  if (
    current.kind === 'item' &&
    isOlderArtifactVersion(payload.versionRef, record(current.item.payload)?.versionRef)
  )
    return entries;
  return entries.map((entry, index) => (index === same ? candidate : entry));
}

export function presentationEntries(state: SessionViewState): PresentationEntry[] {
  const all = Object.values(state.items);
  const unresolvedQuestions = openQuestions(state);
  // A session has one meeting. Admission's service origin identifies its
  // organizing inputs; neither message text nor use of a meeting tool does.
  const isMeetingOperation = (item: SessionItemView) =>
    item.kind === 'notice' && record(item.payload)?.origin === 'meeting-organizer';
  const meetingInputs = new Set(
    all.filter(isMeetingOperation).flatMap((item) => {
      const seq = inputSeqOf(record(item.payload)?.inputSeq);
      return seq === undefined ? [] : [seq];
    })
  );
  const artifactKey = (payload: unknown): string | undefined => {
    const value = record(payload);
    return typeof value?.resourceId === 'string' &&
      typeof value.versionRef === 'string' &&
      typeof value.digest === 'string'
      ? JSON.stringify([value.resourceId, value.versionRef, value.digest.replace(/^sha256:/, '')])
      : undefined;
  };
  const artifactRuns = new Map<string, string>();
  for (const item of all) {
    const receipt = officeArtifactReceipt(item);
    const runId = record(item.payload)?.runId;
    if (receipt && typeof runId === 'string') artifactRuns.set(artifactKey(receipt)!, runId);
  }
  const availableArtifacts = new Set(
    all
      .filter((item) => item.kind === 'artifact_version')
      .map((item) => artifactKey(item.payload))
      .filter(Boolean)
  );
  const isModelDispatch = (payload: unknown): boolean => {
    const view = presentCall(payload);
    return view.identity === 'model.generate' || view.activity?.action === 'generate';
  };
  const relationRuns = new Set<string>();
  const modelCounts = new Map<string, number>();
  for (const item of all) {
    if (item.kind !== 'call') continue;
    const payload = record(item.payload);
    if (typeof payload?.parentRunId === 'string' && payload.delegationId)
      relationRuns.add(payload.parentRunId);
    if (typeof payload?.runId === 'string' && typeof payload.sourceModelCallId === 'string')
      relationRuns.add(payload.runId);
    if (typeof payload?.runId !== 'string' || !isModelDispatch(payload)) continue;
    const count = (modelCounts.get(payload.runId) ?? 0) + 1;
    modelCounts.set(payload.runId, count);
    if (count > 1) relationRuns.add(payload.runId);
  }
  // A model dispatch is the turn itself, represented by its message or the
  // live status. Only a failure without any message stays as a visible fact.
  const hiddenModelDispatch = (item: (typeof all)[number]): boolean => {
    if (!isModelDispatch(item.payload)) return false;
    const p = record(item.payload);
    if (typeof p?.runId === 'string' && relationRuns.has(p.runId)) return false;
    const hasMessage =
      typeof p?.runId === 'string' &&
      typeof p.callId === 'string' &&
      all.some((candidate) => {
        const message = record(candidate.payload);
        return (
          candidate.kind === 'agent_message' &&
          message?.runId === p.runId &&
          message?.callId === p.callId
        );
      });
    const hasFailureSettlement =
      typeof p?.runId === 'string' &&
      all.some((candidate) => {
        const settlement = record(candidate.payload);
        return (
          settlement &&
          settlement.runId === p.runId &&
          settlement.lastEventType === 'run.settled' &&
          settlement.status === 'failed' &&
          !!settlement.failure
        );
      });
    return (
      hasMessage ||
      hasFailureSettlement ||
      !['failed', 'unknown'].includes(presentCall(item.payload).status)
    );
  };
  const draftTool = (entry: TimelineEntry): string | undefined =>
    entry.kind === 'preview' && state.previews[entry.itemId]?.tool
      ? (state.previews[entry.itemId]!.tool!.name ?? '')
      : undefined;
  const isDraft = (entry: TimelineEntry): boolean => draftTool(entry) !== undefined;
  const raw = timelineEntries(state).filter((entry) => {
    // Plan updates are shown by the plan card itself.
    if (entry.kind === 'preview') return !draftTool(entry)?.startsWith('agent.');
    // Link and mirror receipts remain in the ledger. A visible file already
    // represents these updates; repeating them splits a single execution.
    const payload = record(entry.item.payload);
    // Empty public reasoning (including old imports) is not an empty answer.
    if (
      entry.item.kind === 'agent_message' &&
      payload?.externalActivity &&
      !String(payload.text ?? '').trim() &&
      !String(payload.reasoning ?? '').trim()
    )
      return false;
    // Recording controls already show queued/running state. Keep rejected
    // admission visible, but do not emit another chat line for each retry.
    if (isMeetingOperation(entry.item) && !payload?.rejected) return false;
    // The dispatch envelope remains in the ledger; its peer activities form the process.
    if (
      entry.item.kind === 'call' &&
      typeof payload?.tool === 'string' &&
      /^external\.[a-z-]+\.run$/.test(payload.tool) &&
      !['failed', 'unknown'].includes(String(payload.status)) &&
      all.some(
        (item) =>
          record(item.payload)?.runId === payload.runId && record(item.payload)?.externalActivity
      )
    )
      return false;
    const decision = payload?.decision as Parameters<typeof decisionSummary>[0] | undefined;
    if (decision && decisionSummary(decision) === null) return false;
    if (
      entry.item.kind === 'resource_notice' &&
      ['artifact_delivery', 'supersedes'].includes(String(payload?.relation)) &&
      !Number(payload?.staled) &&
      availableArtifacts.has(artifactKey(payload))
    )
      return false;
    return (
      entry.item.kind !== 'call' ||
      (callPresentationRole(entry.item.payload) !== 'internal' &&
        !hiddenModelDispatch(entry.item) &&
        (!entry.item.parentItemId ||
          !all.some(
            (parent) => parent.kind === 'call' && parent.itemId === entry.item.parentItemId
          )))
    );
  });
  const runOf = (entry: TimelineEntry): string | undefined => {
    if (entry.kind === 'preview') return state.previews[entry.itemId]?.runId;
    const payload = record(entry.item.payload);
    if (
      entry.item.kind === 'call' &&
      payload?.delegationId &&
      typeof payload.parentRunId === 'string'
    )
      return payload.parentRunId;
    if (entry.item.kind === 'question' && typeof payload?.askedByRun === 'string')
      return payload.askedByRun;
    if (entry.item.kind === 'artifact_version') {
      const key = artifactKey(payload);
      const producer = key ? artifactRuns.get(key) : undefined;
      if (producer) return producer;
    }
    return typeof payload?.runId === 'string' ? payload.runId : undefined;
  };
  const inputOfRun = new Map<string, string>();
  for (const input of state.inputs) {
    const runId = record(input.claim)?.claimedByRun;
    if (typeof runId === 'string') inputOfRun.set(runId, String(input.inputSeq));
  }
  for (const item of all) {
    const p = record(item.payload);
    const seq = inputSeqOf(p?.answeringInputSeq);
    if (typeof p?.runId === 'string' && seq !== undefined) inputOfRun.set(p.runId, seq);
  }
  // A question answer is another admitted input, but a task continuation is
  // still the same visible reply. Conversational responses deliberately start
  // a new turn. Use server lineage, including hidden input receipts, not text.
  const continuationOfInput = new Map<string, string>();
  for (const input of state.inputs) {
    const source = input.questionContinuation;
    if (source?.responseMode === 'continue')
      continuationOfInput.set(String(input.inputSeq), source.runId);
  }
  for (const item of all) {
    const p = record(item.payload);
    const seq = inputSeqOf(p?.inputSeq);
    if (
      item.kind === 'user_message' &&
      p?.origin === 'question-answer' &&
      p.responseMode === 'continue' &&
      typeof p.continuationRunId === 'string' &&
      seq
    )
      continuationOfInput.set(seq, p.continuationRunId);
  }
  const inputKey = (seq: string): string => {
    if (meetingInputs.has(seq)) return 'operation:meeting-organizer';
    const seen = new Set<string>();
    let current = seq;
    while (!seen.has(current)) {
      seen.add(current);
      const predecessor = continuationOfInput.get(current);
      if (!predecessor) return `input:${current}`;
      const priorSeq = inputOfRun.get(predecessor);
      if (!priorSeq) return `run:${predecessor}`;
      // Never join a cycle or a future input from malformed lineage.
      if (Number(priorSeq) >= Number(current)) return `input:${seq}`;
      current = priorSeq;
    }
    return `input:${seq}`;
  };
  const turnKey = (entry: TimelineEntry): string | undefined => {
    const runId = runOf(entry);
    const payload = entry.kind === 'item' ? record(entry.item.payload) : undefined;
    const external = record(payload?.externalActivity);
    if (!runId && payload?.historical === true && external)
      return `history:${JSON.stringify([external.provider, external.threadId, external.turnId])}`;
    const seq =
      (entry.kind === 'item' && entry.item.kind === 'artifact_version' && runId
        ? inputOfRun.get(runId)
        : undefined) ??
      inputSeqOf(payload?.answeringInputSeq) ??
      (runId ? inputOfRun.get(runId) : undefined);
    return seq !== undefined ? inputKey(seq) : runId ? `run:${runId}` : undefined;
  };
  const member = (entry: TimelineEntry): boolean => {
    if (entry.kind === 'preview') return true;
    const kind = entry.item.kind;
    if (kind === 'call' || kind === 'agent_message') return true;
    if (['artifact_version', 'plan', 'surface', 'question'].includes(kind))
      return turnKey(entry) !== undefined;
    return (
      kind === 'notice' &&
      (runOf(entry) !== undefined || record(entry.item.payload)?.externalTurn === true)
    );
  };
  // File links and delivery rows are recorded by the session, not the run.
  // They join a turn already open for the same input but never start one.
  const joins = (entry: TimelineEntry, key: string | undefined): boolean =>
    key !== undefined &&
    entry.kind === 'item' &&
    ['resource_notice', 'delivery'].includes(entry.item.kind) &&
    turnKey(entry) === key;
  // Adoption receipts can be recorded after the dispatch they enabled.
  // They are metadata, not a later execution step that turns the final answer into progress.
  const substantive = (entry: TimelineEntry): boolean => {
    if (entry.kind === 'preview') return true;
    if (entry.item.kind === 'agent_message') return true;
    if (entry.item.kind !== 'call') return false;
    const p = record(entry.item.payload);
    const action = presentCall(entry.item.payload).activity?.action;
    return (
      !['skillLoad', 'pluginLoad'].includes(action ?? '') &&
      !['skill.applied', 'plugin.applied'].includes(String(p?.lastEventType))
    );
  };
  const settlementOf = (runId: string) =>
    all.find((i) => {
      const p = record(i.payload);
      return p?.runId === runId && p?.lastEventType === 'run.settled';
    });

  /** `askedAt`: when the user message this turn answers was sent. */
  const buildTurn = (
    entries: TimelineEntry[],
    key: string,
    askedAt?: number,
    respondingToHuman = false
  ): TurnEntry => {
    const background = key.startsWith('operation:meeting-organizer:') && !respondingToHuman;
    const runIds = [...new Set(entries.map(runOf).filter((id): id is string => !!id))];
    const isSettlement = (entry: TimelineEntry): boolean =>
      entry.kind === 'item' && record(entry.item.payload)?.lastEventType === 'run.settled';
    const externalTurn = entries.findLast(
      (entry) => entry.kind === 'item' && record(entry.item.payload)?.externalTurn === true
    );
    const externalState =
      externalTurn?.kind === 'item' ? record(externalTurn.item.payload) : undefined;
    const externalHistory = entries.some(
      (entry) =>
        entry.kind === 'item' &&
        record(entry.item.payload)?.historical === true &&
        record(entry.item.payload)?.externalActivity
    );
    const notices = entries.filter(
      (entry) =>
        isSettlement(entry) &&
        (!background || runOf(entry) === runIds.at(-1)) &&
        (entry.kind !== 'item' ||
          entry.item.kind !== 'agent_message' ||
          ['failed', 'canceled', 'cancelled'].includes(String(record(entry.item.payload)?.status)))
    );
    const surfaces = entries.filter((e) => {
      if (e.kind !== 'item') return false;
      const decision = record(record(e.item.payload)?.decision);
      return (
        ['surface', 'delivery'].includes(e.item.kind) ||
        // Resolving a decision replaces its card in place; it must not jump
        // ahead of the answer when the receipt becomes applied or canceled.
        decision?.providerKind === 'human'
      );
    });
    const fileNotices = entries.filter(
      (e) => e.kind === 'item' && e.item.kind === 'resource_notice'
    );
    let latestFiles: TimelineEntry[] = [];
    for (const entry of entries) {
      if (entry.kind !== 'item' || entry.item.kind !== 'artifact_version') continue;
      latestFiles = newestFile(latestFiles, entry);
    }
    const files = [...latestFiles, ...fileNotices];
    // Question receipts stay where the question was asked, before resumed work.
    // They are part of the conversation sequence, not end-of-turn deliverables.
    const flow = entries.filter(
      (entry) =>
        !notices.includes(entry) &&
        entry !== externalTurn &&
        !surfaces.includes(entry) &&
        !fileNotices.includes(entry) &&
        !(entry.kind === 'item' && entry.item.kind === 'artifact_version')
    );
    const last = flow.findLast(substantive);
    // A repeated settlement is removed by orderedItems. Later control/tool
    // receipts must not bury the message that the settled run confirmed as
    // its final answer. Match the authoritative text and the same run only.
    const lastRunId = last && runOf(last);
    const finalSettlement = lastRunId ? settlementOf(lastRunId) : undefined;
    const confirmedText =
      record(finalSettlement?.payload)?.status === 'succeeded'
        ? settlementAnswer(finalSettlement?.payload)
        : '';
    const confirmedAnswer = confirmedText
      ? flow.findLast(
          (entry) =>
            entry.kind === 'item' &&
            entry.item.kind === 'agent_message' &&
            runOf(entry) === lastRunId &&
            settlementAnswer(entry.item.payload) === confirmedText
        )
      : undefined;
    // A call still being written is a step: text before it is not the answer.
    const explicitFinal = flow.findLast(
      (entry) =>
        entry.kind === 'item' &&
        entry.item.kind === 'agent_message' &&
        record(entry.item.payload)?.phase === 'final_answer'
    );
    const lastRunActive =
      lastRunId &&
      (record(state.liveRun)?.id === lastRunId ||
        Object.values(state.previews).some((preview) => preview.runId === lastRunId) ||
        all.some(
          (item) =>
            record(item.payload)?.runId === lastRunId && record(item.payload)?.status === 'running'
        ));
    // A human supplement splits the organizer's continuous work into a chat
    // turn. Its committed reply remains visible while the next transcript waits.
    const meetingReply =
      respondingToHuman && key.startsWith('operation:meeting-organizer:')
        ? flow.find(
            (entry) =>
              entry.kind === 'item' &&
              entry.item.kind === 'agent_message' &&
              record(entry.item.payload)?.status === 'succeeded' &&
              !!record(entry.item.payload)?.text &&
              record(entry.item.payload)?.phase !== 'commentary'
          )
        : undefined;
    const answer = background
      ? undefined
      : (meetingReply ??
        explicitFinal ??
        (last &&
        last.kind === 'item' &&
        last.item.kind === 'agent_message' &&
        (!lastRunActive ||
          TERMINAL.includes(String(record(finalSettlement?.payload)?.status)) ||
          (externalHistory && TERMINAL.includes(String(externalState?.status)))) &&
        record(last.item.payload)?.phase !== 'commentary' &&
        !(record(last.item.payload)?.reasoning && !record(last.item.payload)?.text)
          ? last
          : confirmedAnswer));
    const isPlan = (entry: TimelineEntry) =>
      entry.kind === 'item' && entry.item.kind === 'plan' && !record(entry.item.payload)?.goalId;
    // Question answers and resumed runs can belong to the same task turn.
    // Show its latest checklist, retaining older projections in the store.
    // Goals share the item kind but are independent of the task checklist.
    const latestPlan = flow.findLast(isPlan);
    const allSteps = flow.filter(
      (entry) => entry !== answer && (!isPlan(entry) || entry === latestPlan)
    );
    const calls = allSteps.flatMap((e) =>
      e.kind === 'item' && e.item.kind === 'call' && callPresentationRole(e.item.payload) === 'call'
        ? [e.item]
        : []
    );
    const settlements = runIds.map(settlementOf);
    const terminal =
      runIds.length > 0 &&
      settlements.every((s) => TERMINAL.includes(String(record(s?.payload)?.status)));
    const outcome = record(settlements.at(-1)?.payload)?.status;
    const family = callFamily(calls, all).filter(
      (i) => i.kind === 'call' && callPresentationRole(i.payload) === 'call'
    );
    const legacySettled =
      runIds.length === 0 &&
      !!answer &&
      family.every((i) =>
        ['succeeded', 'completed', 'failed', 'cancelled'].includes(presentCall(i.payload).status)
      );
    const settled =
      terminal ||
      (!externalHistory && legacySettled) ||
      (externalHistory && TERMINAL.includes(String(externalState?.status))) ||
      (runIds.length === 0 &&
        !externalHistory &&
        entries.every(
          (entry) => entry.kind === 'item' && record(entry.item.payload)?.historical === true
        ));
    const runningCalls = family.filter((i) => presentCall(i.payload).status === 'running');
    const pendingDecision = all.findLast((item) => {
      const payload = record(item.payload);
      const decision = record(payload?.decision);
      return (
        item.kind === 'notice' &&
        runIds.includes(String(payload?.runId)) &&
        decision?.providerKind === 'human' &&
        ['pending', 'answered'].includes(String(decision.status))
      );
    });
    const pendingQuestion = unresolvedQuestions.findLast((item) => {
      const payload = record(item.payload);
      return payload?.blocking === 'run' && runIds.includes(String(runOf({ kind: 'item', item })));
    });
    // A durable blocking question can outlive its asking run. The turn remains
    // waiting, without claiming that the model is still executing.
    const running =
      !!pendingQuestion ||
      (!settled &&
        ((externalState?.status === 'running' && externalState.observation !== 'unavailable') ||
          !!pendingDecision ||
          runningCalls.length > 0 ||
          entries.some((e) => e.kind === 'preview') ||
          (!!state.session?.mainRunId &&
            runIds.includes(state.session.mainRunId) &&
            !!state.liveRun)));
    // Continuation runs can share an input group. Only the active run owns the
    // live plan; without an update, the prior checklist remains historical.
    const activeRunId =
      state.session?.mainRunId && runIds.includes(state.session.mainRunId)
        ? state.session.mainRunId
        : runIds.findLast(
            (id) => !TERMINAL.includes(String(record(settlementOf(id)?.payload)?.status))
          );
    const plan = running
      ? allSteps.findLast((entry) => isPlan(entry) && runOf(entry) === activeRunId)
      : undefined;
    const steps = allSteps;
    const attention =
      !!pendingDecision || !!pendingQuestion || family.some((i) => hasPendingApproval(i.payload));
    let live: LiveActivity | undefined;
    if (running) {
      const isRunningCall = (entry: TimelineEntry) =>
        entry.kind === 'item' &&
        entry.item.kind === 'call' &&
        callPresentationRole(entry.item.payload) === 'call' &&
        presentCall(entry.item.payload).status === 'running';
      const latest = flow.findLast(
        (entry) =>
          isDraft(entry) ||
          isRunningCall(entry) ||
          (entry.kind === 'preview' && !isDraft(entry)) ||
          (entry.kind === 'item' &&
            entry.item.kind === 'agent_message' &&
            record(entry.item.payload)?.status === 'running')
      );
      const pending = family.findLast((i) => hasPendingApproval(i.payload));
      // A running delegation reports its deepest running step.
      const deepest = (item: SessionItemView): SessionItemView => {
        const child = runningCalls.findLast((candidate) => candidate.parentItemId === item.itemId);
        return child ? deepest(child) : item;
      };
      live = pendingQuestion
        ? { kind: 'question', item: pendingQuestion }
        : pendingDecision
          ? { kind: 'decision', item: pendingDecision }
          : pending
            ? { kind: 'approval', item: pending }
            : latest?.kind === 'preview' && isDraft(latest)
              ? { kind: 'draft', itemId: latest.itemId }
              : latest?.kind === 'item'
                ? latest.item.kind === 'agent_message'
                  ? { kind: 'reply', itemId: latest.item.itemId }
                  : { kind: 'call', item: deepest(latest.item) }
                : latest?.kind === 'preview' && previewText(state, latest.itemId)
                  ? { kind: 'reply', itemId: latest.itemId }
                  : { kind: 'thinking' };
    }
    const recordedAt = entries.flatMap((entry) => {
      const at = entry.kind === 'item' ? timeOf(entry.item) : undefined;
      return at === undefined ? [] : [at];
    });
    if (askedAt !== undefined) recordedAt.push(askedAt);
    // Waiting for the user may take hours; it is not current execution time.
    const activeTimes =
      activeRunId && runIds.length > 1
        ? entries.flatMap((entry) => {
            const at =
              entry.kind === 'item' && runOf(entry) === activeRunId
                ? timeOf(entry.item)
                : undefined;
            return at === undefined ? [] : [at];
          })
        : [];
    const activeInput = state.inputs.find(
      (input) => activeRunId && String(input.inputSeq) === inputOfRun.get(activeRunId)
    );
    if (activeInput && Number.isFinite(Date.parse(activeInput.createdAt)))
      activeTimes.push(Date.parse(activeInput.createdAt));
    let process: ProcessEntry | undefined;
    if (
      calls.length ||
      steps.some(
        (entry) =>
          entry.kind === 'preview' || (entry.kind === 'item' && entry.item.kind === 'agent_message')
      ) ||
      (background && steps.length) ||
      externalHistory ||
      steps.some((entry) => entry.kind === 'item' && record(entry.item.payload)?.externalActivity)
    ) {
      // Hidden model dispatches still contribute their real start timestamps.
      const timedCalls = runIds.length
        ? all.filter(
            (item) =>
              item.kind === 'call' &&
              callPresentationRole(item.payload) === 'call' &&
              runIds.includes(String(record(item.payload)?.runId)) &&
              !item.parentItemId
          )
        : calls;
      const starts = timedCalls
        .map((i) => Date.parse(String(record(i.payload)?.timelineAt)))
        .filter(Number.isFinite);
      const end = Date.parse(String(record(settlements.at(-1)?.payload)?.timelineAt));
      const executionMs = runIds.reduce((total, id) => {
        const from = timedCalls
          .filter((item) => record(item.payload)?.runId === id)
          .map((item) => Date.parse(String(record(item.payload)?.timelineAt)))
          .filter(Number.isFinite);
        const to = Date.parse(String(record(settlementOf(id)?.payload)?.timelineAt));
        return (
          total + (from.length && Number.isFinite(to) ? Math.max(0, to - Math.min(...from)) : 0)
        );
      }, 0);
      process = {
        kind: 'process',
        key,
        entries: steps,
        settled,
        running,
        attention,
        ...(background ? { currentRunId: runIds.at(-1) } : {}),
        outcome:
          typeof outcome === 'string'
            ? outcome
            : externalHistory && typeof externalState?.status === 'string'
              ? externalState.status
              : undefined,
        ...(externalHistory && (!externalState || externalState.observation !== 'current')
          ? {
              observation:
                externalState?.observation === 'partial'
                  ? ('partial' as const)
                  : ('unavailable' as const)
            }
          : {}),
        duration:
          terminal && starts.length
            ? runIds.length > 1
              ? durationLabel(0, executionMs)
              : durationLabel(Math.min(...starts), end)
            : undefined
      };
    }
    const inputSeq = Number(/^input:(\d+):/.exec(key)?.[1]);
    const inputSequences = runIds
      .map((id) => Number(inputOfRun.get(id)))
      .filter((seq) => Number.isSafeInteger(seq) && seq > 0);
    return {
      kind: 'turn',
      key,
      ...(background ? { background: true } : {}),
      runIds,
      ...(Number.isSafeInteger(inputSeq) && inputSeq > 0 ? { inputSeq } : {}),
      ...(inputSequences.length ? { throughInputSeq: Math.max(...inputSequences) } : {}),
      ...(process ? { process } : {}),
      inline: process ? [] : steps,
      ...(answer ? { answer } : {}),
      surfaces,
      files,
      notices,
      running,
      ...(plan ? { plan } : {}),
      ...(live ? { live } : {}),
      ...(recordedAt.length || activeTimes.length
        ? { startedAt: Math.min(...(running && activeTimes.length ? activeTimes : recordedAt)) }
        : {})
    };
  };

  const result: PresentationEntry[] = [];
  let turn: { key: string | undefined; entries: TimelineEntry[] } | undefined;
  let askedAt: number | undefined;
  let respondingToHuman = false;
  const close = () => {
    if (!turn) return;
    const first = turn.entries[0]!;
    // A steer message can split one input's work into two visible turns.
    // A preview and its durable projection are the same item. Changing this
    // key on persistence would remount the whole turn and reset disclosures.
    const firstId = first.kind === 'item' ? first.item.itemId : first.itemId;
    result.push(
      buildTurn(turn.entries, `${turn.key ?? 'turn'}:${firstId}`, askedAt, respondingToHuman)
    );
    turn = undefined;
    askedAt = undefined;
    respondingToHuman = false;
  };
  for (const entry of raw) {
    // A delayed projection may arrive after the next run has started. Attach
    // its immutable file to the producing turn instead of reopening that run.
    if (entry.kind === 'item' && entry.item.kind === 'artifact_version') {
      const key = turnKey(entry);
      if (key && turn?.key !== key) {
        const prior = result.findLast(
          (value): value is TurnEntry => value.kind === 'turn' && value.key.startsWith(`${key}:`)
        );
        if (prior) {
          prior.files = newestFile(prior.files, entry);
          continue;
        }
      }
    }
    if (turn && joins(entry, turn.key)) {
      turn.entries.push(entry);
      continue;
    }
    if (!member(entry)) {
      close();
      result.push(entry);
      if (entry.kind === 'item' && entry.item.kind === 'user_message') {
        askedAt = timeOf(entry.item);
        respondingToHuman = true;
      }
      continue;
    }
    const key = turnKey(entry);
    const prior = turn?.entries.at(-1);
    // Records without run identity: a reply ends its turn, as before.
    if (
      turn &&
      (turn.key !== key ||
        (key === undefined && prior?.kind === 'item' && prior.item.kind === 'agent_message'))
    )
      close();
    turn ??= { key, entries: [] };
    turn.entries.push(entry);
  }
  close();
  return result;
}
