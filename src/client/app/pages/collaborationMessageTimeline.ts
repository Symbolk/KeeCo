import type {
  CollaborationRunOutputDeltaView,
  CollaborationRunUserInputView,
  CollaborationRunView
} from '@tlaic/shared/api';
import type { CollaborationRunInputResultView } from '@tlaic/shared/api';
import {
  collectCollaborationRunInvocationItems,
  type CollaborationRunInvocationItem
} from './collaborationRunActivityItems';
import {
  attributedCollaborationTaskReplies,
  compareCollaborationTimestamps,
  type CollaborationPrimaryItem,
  type CollaborationPrimaryItemIdentity
} from './collaborationPrimaryProjection';
import { collaborationResultText } from './collaborationTaskDelivery';

/** One projected human interaction rendered as its own timeline entry. */
export type CollaborationInteractionItem = Extract<
  CollaborationPrimaryItem,
  { kind: 'interaction' }
>;

export interface CollaborationAssistantMessage {
  kind: 'assistant';
  id: string;
  stepId: string;
  createdAt: string;
  deltas: CollaborationRunOutputDeltaView[];
  invocations: CollaborationRunInvocationItem[];
  content?: string;
  preparation?: boolean;
  result?: boolean;
  /** Compact live status only: this author is working but has published nothing yet. */
  statusOnly?: boolean;
  inputResults?: CollaborationRunInputResultView[];
  /** Stable primary identity when this message carries a body-allowed publication. */
  primary?: CollaborationPrimaryItemIdentity;
}

export type CollaborationTimelineMessage =
  | CollaborationAssistantMessage
  | (CollaborationPrimaryItemIdentity & { kind: 'user'; input: CollaborationRunUserInputView })
  | (CollaborationPrimaryItemIdentity & {
      kind: 'interaction';
      interaction: CollaborationInteractionItem;
    });

type Fact = {
  id: string;
  stepId: string;
  createdAt: string;
  turn?: number;
  delta?: CollaborationRunOutputDeltaView;
  invocation?: CollaborationRunInvocationItem;
  input?: CollaborationRunUserInputView;
  interaction?: CollaborationInteractionItem;
  content?: string;
  preparation?: boolean;
  result?: boolean;
  statusOnly?: boolean;
  inputResult?: CollaborationRunInputResultView;
  primary?: CollaborationPrimaryItemIdentity;
};

function publishedDeltaText(deltas: CollaborationRunOutputDeltaView[] | undefined): string {
  return (deltas ?? [])
    .filter((delta) => (delta.kind === 'answer' || delta.kind === 'message') && delta.text)
    .sort((left, right) => left.turn - right.turn || left.sequence - right.sequence)
    .map((delta) => delta.text)
    .join('');
}

function lastTurnAnswer(deltas: CollaborationRunOutputDeltaView[] | undefined): string {
  const answer = (deltas ?? []).filter(
    (delta) => (delta.kind === 'answer' || delta.kind === 'message') && delta.text
  );
  const turn = answer.reduce((latest, delta) => Math.max(latest, delta.turn), 0);
  return answer
    .filter((delta) => delta.turn === turn)
    .sort((left, right) => left.sequence - right.sequence)
    .map((delta) => delta.text)
    .join('')
    .trim();
}

/**
 * Project existing message facts; run/agent grouping never determines their
 * position. Active authors with no publications yet still get one compact
 * status entry so a live run always has a body-visible state.
 */
export function collaborationMessageTimeline(
  run: CollaborationRunView,
  interactions: CollaborationInteractionItem[] = [],
  activeAuthorStepIds: string[] = []
): CollaborationTimelineMessage[] {
  const facts: Fact[] = [];
  const replies = attributedCollaborationTaskReplies(run);
  const hostAnswer = collaborationResultText(run.result);
  const stepStreams = run.steps
    .map((step) => publishedDeltaText(step.outputDeltas))
    .filter((text) => text.length > 0);
  const stepFinalAnswers = run.steps.map((step) => lastTurnAnswer(step.outputDeltas));
  // The settled host answer is the same publication the steps already streamed.
  // Showing it again would duplicate the live reply when the run completes.
  const hostShownBySteps =
    hostAnswer.length > 0 &&
    (stepFinalAnswers.some((answer) => answer === hostAnswer) ||
      (stepStreams.length > 0 &&
        (stepStreams.length === 1
          ? hostAnswer.startsWith(stepStreams[0]!)
          : hostAnswer === stepStreams.join('\n\n'))));
  const sources = [
    {
      stepId: '',
      deltas: run.planningOutputDeltas,
      output: run.result,
      completedAt: run.updatedAt
    },
    ...run.steps.map((step) => ({
      stepId: step.id,
      deltas: step.outputDeltas,
      output:
        step.output ?? run.deliveries?.find((delivery) => delivery.stepId === step.id)?.output,
      completedAt: step.agentLoop?.turns
        .flatMap((turn) => turn.steps.map((activity) => activity.completedAt))
        .filter((value): value is string => Boolean(value))
        .sort(compareCollaborationTimestamps)
        .at(-1)
    }))
  ];

  for (const source of sources) {
    const own: Fact[] = [];
    for (const delta of source.deltas ?? []) {
      // Host answer deltas are private planner control data. Delegate answer
      // deltas, like native Host message deltas, are actual published prose.
      if (
        (!source.stepId && delta.kind === 'answer') ||
        !delta.text ||
        (delta.kind === 'reasoning' && !delta.text.replace(/<\/?think>/giu, '').trim())
      )
        continue;
      own.push({
        id: `${source.stepId || 'host'}:${delta.kind}:${delta.turn}:${delta.sequence}`,
        stepId: source.stepId,
        createdAt: delta.createdAt,
        turn: delta.turn,
        delta: delta.kind === 'answer' ? { ...delta, kind: 'message' } : delta
      });
    }
    for (const invocation of collectCollaborationRunInvocationItems(run, source.stepId)) {
      own.push({
        id: `invocation:${invocation.id}`,
        stepId: source.stepId,
        createdAt: invocation.activity.startedAt || run.createdAt,
        turn: invocation.turn,
        invocation
      });
    }
    own.sort((a, b) => compareCollaborationTimestamps(a.createdAt, b.createdAt));
    const prose = own.filter((fact) => fact.delta?.kind === 'message');
    const stepText = publishedDeltaText(source.deltas).trim();
    const settledOnStep =
      Boolean(source.stepId) &&
      !collaborationResultText(source.output) &&
      stepStreams.length === 1 &&
      stepText === stepStreams[0] &&
      hostAnswer.startsWith(stepText);
    const finalAnswerOnStep = Boolean(
      source.stepId && hostShownBySteps && lastTurnAnswer(source.deltas) === hostAnswer
    );
    const content =
      collaborationResultText(source.output) ||
      (settledOnStep || finalAnswerOnStep ? hostAnswer : '');
    const result =
      finalAnswerOnStep ||
      replies.some((reply) => (reply.stepId || '') === source.stepId && reply.content === content);
    const streamed = prose
      .map((fact) => fact.delta!.text)
      .join('')
      .trim();
    // Settlement annotates the already-published message when it is the same
    // text. It must not move that text below later speakers or duplicate it.
    const matching = content && streamed.endsWith(content);
    const last = prose.at(-1);
    const partial = prose
      .filter((fact) => fact.turn === last?.turn)
      .map((fact) => fact.delta!.text)
      .join('')
      .trim();
    const replyPrimary = (sourceStepId: string): CollaborationPrimaryItemIdentity => ({
      kind: 'published_reply',
      id: `reply:${sourceStepId || 'host'}`,
      runId: run.runId,
      sourceEventId: sourceStepId ? `delivery:${sourceStepId}` : `result:${run.runId}`
    });
    if (matching) {
      if (result) prose.at(-1)!.result = true;
      if (result) prose.at(-1)!.primary = replyPrimary(source.stepId);
    } else if (
      content &&
      (source.stepId || result) &&
      !(hostShownBySteps && !source.stepId) &&
      partial &&
      content.startsWith(partial) &&
      last?.delta
    ) {
      // A snapshot may contain the tail that was not delivered by the stream.
      // Publish only that tail, preserving earlier speakers and message anchors.
      own.push({
        ...last,
        id: `${source.stepId || 'host'}:settled`,
        createdAt: source.completedAt || run.updatedAt,
        delta: {
          ...last.delta,
          sequence: last.delta.sequence + 1,
          text: content.slice(partial.length),
          createdAt: source.completedAt || run.updatedAt
        },
        result,
        primary: result ? replyPrimary(source.stepId) : undefined
      });
    } else if (content && (source.stepId || result) && !(hostShownBySteps && !source.stepId)) {
      own.push({
        id: `${source.stepId || 'host'}:output`,
        stepId: source.stepId,
        createdAt: source.completedAt || run.updatedAt,
        content,
        result,
        primary: result ? replyPrimary(source.stepId) : undefined
      });
    }
    facts.push(...new Map(own.map((fact) => [fact.id, fact])).values());
  }

  for (const input of run.userInputs ?? []) {
    if (input.source === 'form') continue;
    facts.push({ id: input.id, stepId: '', createdAt: input.createdAt, input });
  }
  // Every human interaction — pending, settled or legacy receipt — enters the
  // body as its own durable entry; a card never rides inside an author stream.
  for (const interaction of interactions) {
    facts.push({
      id: `interaction:${interaction.interactionId}`,
      stepId: '',
      createdAt: interaction.createdAt,
      interaction
    });
  }
  for (const stepId of new Set(activeAuthorStepIds)) {
    if (!facts.some((fact) => fact.stepId === stepId && !fact.input && !fact.interaction)) {
      facts.push({
        id: `status:${stepId || 'host'}`,
        stepId,
        createdAt: run.createdAt,
        statusOnly: true
      });
    }
  }

  facts.sort((a, b) => compareCollaborationTimestamps(a.createdAt, b.createdAt));
  const messages: CollaborationTimelineMessage[] = [];
  const authorTurns = new Map<string, CollaborationAssistantMessage>();
  for (const fact of facts) {
    if (fact.input) {
      messages.push({
        kind: 'user',
        id: fact.id,
        runId: run.runId,
        sourceEventId: fact.id,
        input: fact.input
      });
      authorTurns.clear();
      continue;
    }
    if (fact.interaction) {
      messages.push({
        kind: 'interaction',
        id: fact.id,
        runId: run.runId,
        sourceEventId: fact.interaction.interactionId,
        interaction: fact.interaction
      });
      authorTurns.clear();
      continue;
    }
    // Parallel authors update their own turn in place. Human messages and
    // interaction cards form boundaries that later output cannot cross.
    const key = `${fact.stepId}:${fact.turn ?? 'output'}`;
    const previous = messages.at(-1);
    const message =
      authorTurns.get(key) ??
      (fact.turn === undefined && previous?.kind === 'assistant' && previous.stepId === fact.stepId
        ? previous
        : undefined);
    const target: CollaborationAssistantMessage = message ?? {
      kind: 'assistant',
      id: fact.id,
      stepId: fact.stepId,
      createdAt: fact.createdAt,
      deltas: [],
      invocations: []
    };
    if (!message) messages.push(target);
    authorTurns.set(key, target);
    if (fact.delta) target.deltas.push(fact.delta);
    if (fact.invocation) target.invocations.push(fact.invocation);
    if (fact.content) target.content = fact.content;
    if (fact.preparation) target.preparation = true;
    if (fact.result) target.result = true;
    if (fact.primary) target.primary = fact.primary;
    if (fact.statusOnly) target.statusOnly = true;
    if (fact.inputResult) (target.inputResults ??= []).push(fact.inputResult);
  }
  return messages.filter(
    (message) =>
      message.kind !== 'assistant' ||
      message.statusOnly ||
      message.invocations.length > 0 ||
      message.content ||
      message.deltas.some((delta) => delta.text.trim())
  );
}

/** Historical execution-only snapshots have no cross-author message clock. */
export function hasCollaborationMessageTimeline(run: CollaborationRunView): boolean {
  return Boolean(
    run.preparationStages?.length ||
    run.planningOutputDeltas?.length ||
    collectCollaborationRunInvocationItems(run).length ||
    run.userInputs?.length ||
    run.inputResults?.length ||
    run.inputRequests?.length ||
    run.inputHistory?.length ||
    run.approvalHistory?.length ||
    run.approvalRequest ||
    run.planningOutputDeltas?.some((delta) => delta.kind === 'message') ||
    run.steps.some(
      (step) =>
        step.outputDeltas?.length ||
        step.agentLoop?.turns.some((turn) => turn.steps.some((activity) => activity.startedAt))
    )
  );
}
