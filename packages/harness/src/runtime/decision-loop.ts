import type { Context, Plugin } from '@keeco/cordis';
import { DecisionService, type DecisionPolicy, type DecisionRecord } from './decision.js';
import { LlmDispatchBlockedError } from './models.js';
import type { Session } from './session.js';
import type { Agent } from './agent.js';
import { createUserMessage } from './types.js';
import { snapshotJsonValue, type JsonValue } from './values.js';

export const AGENT_COMPLETION_DECISION = 'agent.turn.complete';
export const AGENT_RECOVERY_DECISION = 'agent.failure.recover';

const policy: DecisionPolicy = {
  version: '1',
  provider: { id: 'keeco.loop-rules', version: '1' },
  mode: 'enforce',
  timeoutMs: 5000,
  maxContinuations: 2
};

/** Core host plugin; providers and policies can be extended by later host/installation plugins. */
export const agentDecisionPlugin: Plugin.Object = {
  name: 'keeco-decisions',
  inject: ['sessions', 'sessionProjections'],
  apply(ctx) {
    const service = new DecisionService(ctx);
    const validateState = (state: JsonValue) => {
      if (
        !state ||
        typeof state !== 'object' ||
        Array.isArray(state) ||
        typeof (state as Record<string, JsonValue>)['fallback'] !== 'string'
      )
        throw new Error('decision_invalid_loop_state');
    };
    service.registerPoint(
      {
        id: AGENT_COMPLETION_DECISION,
        version: '1',
        choices: ['complete', 'continue', 'block'],
        validateState
      },
      policy
    );
    service.registerPoint(
      {
        id: AGENT_RECOVERY_DECISION,
        version: '1',
        choices: ['retry', 'replan', 'propagate', 'block'],
        validateState
      },
      policy
    );
    service.registerProvider({
      id: 'keeco.loop-rules',
      version: '1',
      kind: 'rule',
      async evaluate({ request }) {
        const fallback = (request.state as { fallback: string }).fallback;
        if (!request.candidates.includes(fallback)) throw new Error('decision_invalid_fallback');
        return { status: 'resolved', choice: fallback };
      }
    });
  }
};

/** An enforced unavailable/uncertain decision cannot turn idle into successful input processing. */
export class DecisionBlockedError extends LlmDispatchBlockedError {
  constructor(
    readonly decisionId: string | null,
    reason: string,
    options?: ErrorOptions
  ) {
    super(`decision_blocked:${reason}`, options);
  }
}

/** A bounded evidence view with explicit omission counts, never privileged model-authored facts. */
export function loopDecisionEvidence(session: Session, turn: number, beforeSeq = Infinity): JsonValue {
  const relevant = session
    .workingEvents()
    .filter(
      (event) =>
        event.seq < beforeSeq && (event.type === 'user/message' ||
        ((event.type === 'assistant/message' || event.type === 'tool/result') &&
          event.data.turn === turn))
    );
  const selected = relevant.slice(-16);
  let bytes = 0;
  const evidence: JsonValue[] = [];
  for (const event of selected.toReversed()) {
    const size = Buffer.byteLength(JSON.stringify(event.data));
    if (bytes + size > 64_000) continue;
    const value = snapshotJsonValue({ seq: event.seq, type: event.type, data: event.data });
    if (value !== undefined) {
      evidence.unshift(value);
      bytes += size;
    }
  }
  return { evidence, omittedEvents: relevant.length - evidence.length };
}

/** Replaying a boundary uses its original evidence head. Later user inputs
 * belong to subsequent work and cannot rewrite an already recorded decision. */
function boundaryEvidence(session: Session, turn: number, point: string, occurrence: string) {
  const requested = session.workingEvents().find((event) =>
    event.type === 'decision/requested' && event.data.request.point === point &&
    event.data.request.occurrence === occurrence);
  return loopDecisionEvidence(session, turn, requested?.seq);
}

export async function decideLoopBoundary(
  ctx: Context,
  session: Session,
  input: {
    point: string;
    turn: number;
    step: number;
    occurrence: string;
    state: JsonValue;
    candidates: readonly string[];
    fallback: string;
  },
  signal: AbortSignal
): Promise<{ choice: string; record?: DecisionRecord }> {
  const service = ctx.get('decision');
  if (!service) return { choice: input.fallback }; // Explicit compatibility for independently composed legacy hosts.
  let record: DecisionRecord;
  try {
    record = await service.evaluate(
      session,
      {
        point: input.point,
        turn: input.turn,
        step: input.step,
        occurrence: input.occurrence,
        state: { fallback: input.fallback, facts: input.state },
        candidates: input.candidates
      },
      signal
    );
  } catch (cause) {
    signal.throwIfAborted();
    throw new DecisionBlockedError(null, 'evaluation_failed', { cause });
  }
  if (record.binding.policy.mode === 'shadow') return { choice: input.fallback };
  if (
    record.providerKind === 'human' &&
    (record.outcome?.status === 'pending' || record.outcome?.status === 'resolved')
  )
    throw new DecisionWaitingError(record.id);
  if (record.outcome?.status !== 'resolved')
    throw new DecisionBlockedError(record.id, record.outcome?.status ?? 'unresolved');
  const choice = record.outcome.choice;
  if (choice === 'block') throw new DecisionBlockedError(record.id, 'provider_blocked');
  // The compatibility provider preserves the host's existing retry budget.
  // Additional policies may only narrow that authority, never add a retry candidate.
  if (
    choice === 'continue' ||
    (choice === 'retry' && record.binding.policy.provider.id !== 'keeco.loop-rules')
  ) {
    const previous = service
      .records(session)
      .filter(
        (item) =>
          item.id !== record.id &&
          item.request.turn === input.turn &&
          item.request.point === input.point &&
          item.outcome?.status === 'resolved' &&
          (item.outcome.choice === 'continue' || item.outcome.choice === 'retry')
      );
    if (previous.length >= record.binding.policy.maxContinuations)
      throw new DecisionBlockedError(record.id, 'continuation_limit');
  }
  return { choice, record };
}

/** Shared by live execution and crash recovery, with the same durable occurrence and facts. */
export async function reviewAgentCompletion(
  agent: Agent,
  ctx: Context,
  position: { turn: number; step: number },
  signal: AbortSignal
): Promise<void> {
  if (agent.inbox.nextStep.length) return;
  const { turn, step } = position;
  // A concluding tool owns its wait/continuation protocol (e.g. session.question).
  if (
    agent.session
      .workingEvents()
      .some(
        (event) =>
          event.type === 'tool/result' &&
          event.data.turn === turn &&
          event.data.step === step &&
          event.data.continuation?.concludesTurn
      )
  )
    return;
  const completion = await decideLoopBoundary(
    ctx,
    agent.session,
    {
      point: AGENT_COMPLETION_DECISION,
      turn,
      step,
      occurrence: `turn:${turn}:step:${step}:complete`,
      state: boundaryEvidence(agent.session, turn, AGENT_COMPLETION_DECISION, `turn:${turn}:step:${step}:complete`),
      candidates: ['complete', 'continue', 'block'],
      fallback: 'complete'
    },
    signal
  );
  signal.throwIfAborted();
  if (completion.choice === 'continue' && !completion.record?.applied) {
    agent.inbox.splice('next-step', agent.inbox.nextStep.length, 0, [
      createUserMessage({
        source: { kind: 'decision', decisionId: completion.record!.id },
        content: [
          {
            type: 'text',
            text: 'Completion checkpoint: inspect the current request and execution evidence, verify unresolved work, then continue or report a concrete blocker. Do not repeat completed external actions.'
          }
        ]
      })
    ]);
  }
  await applyLoopDecision(ctx, agent.session, completion.record, completion.choice);
}

/** Committed failures can trigger replanning, but cannot authorize replaying tool bodies. */
export async function reviewAgentToolFailures(
  agent: Agent,
  ctx: Context,
  position: { turn: number; step: number },
  signal: AbortSignal
): Promise<void> {
  const { turn, step } = position;
  const results = agent.session
    .workingEvents()
    .filter(
      (event) =>
        event.type === 'tool/result' && event.data.turn === turn && event.data.step === step
    );
  if (
    results.some(
      (event) => event.type === 'tool/result' && event.data.continuation?.concludesTurn
    ) ||
    !results.some((event) => event.type === 'tool/result' && event.data.message.isError)
  )
    return;
  const recovery = await decideLoopBoundary(
    ctx,
    agent.session,
    {
      point: AGENT_RECOVERY_DECISION,
      turn,
      step,
      occurrence: `turn:${turn}:step:${step}:tool-failure`,
      state: boundaryEvidence(agent.session, turn, AGENT_RECOVERY_DECISION, `turn:${turn}:step:${step}:tool-failure`),
      candidates: ['replan', 'block'],
      fallback: 'replan'
    },
    signal
  );
  signal.throwIfAborted();
  await applyLoopDecision(ctx, agent.session, recovery.record, recovery.choice);
}

export async function applyLoopDecision(
  ctx: Context,
  session: Session,
  record: DecisionRecord | undefined,
  choice: string
): Promise<void> {
  if (!record || record.applied) return;
  try {
    await ctx.get('decision')?.markApplied(session, record.id, choice, session.seq - 1);
  } catch (cause) {
    throw new DecisionBlockedError(record.id, 'application_not_durable', { cause });
  }
}

/** A durable human wait is idle without a success receipt. */
export class DecisionWaitingError extends DecisionBlockedError {
  constructor(id: string) {
    super(id, 'awaiting_human');
  }
}

export function waitingHumanDecision(agent: Agent): DecisionRecord | undefined {
  const records = agent.ctx.get('decision')?.records(agent.session) ?? [];
  return records.findLast(
    (record) =>
      record.providerKind === 'human' &&
      record.binding.policy.mode === 'enforce' &&
      !record.applied &&
      (!record.outcome ||
        record.outcome.status === 'pending' ||
        record.outcome.status === 'resolved') &&
      !agent.session
        .workingEvents()
        .some((event) => event.type === 'decision/settled' && event.data.id === record.id)
  );
}

/** Resume an exact saved boundary, without redispatching a committed tool or model result. */
export async function resumeHumanLoopDecision(
  agent: Agent,
  signal: AbortSignal
): Promise<{ turn: number; continuing: boolean; waiting: boolean } | undefined> {
  const service = agent.ctx.get('decision');
  const record = service
    ?.records(agent.session)
    .findLast(
      (item) =>
        item.providerKind === 'human' &&
        item.binding.policy.mode === 'enforce' &&
        [AGENT_COMPLETION_DECISION, AGENT_RECOVERY_DECISION].includes(item.request.point)
    );
  if (!service || !record) return;
  const { turn } = record.request;
  if (record.applied)
    return agent.inbox.nextStep.some(
      (message) => message.source.kind === 'decision' && message.source.decisionId === record.id
    )
      ? { turn, continuing: true, waiting: false }
      : undefined;
  if (
    agent.session
      .workingEvents()
      .some((event) => event.type === 'decision/settled' && event.data.id === record.id)
  )
    return;
  const end = agent.session
    .workingEvents()
    .findLast((event) => event.type === 'turn/end' && event.data.turn === turn);
  if (end?.type === 'turn/end' && ['completed', 'error', 'aborted'].includes(end.data.reason.kind))
    return;
  let resolved: DecisionRecord;
  try {
    resolved = await service.refreshHuman(agent.session, record.id, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof Error) || error.message !== 'decision_response_no_longer_valid')
      throw error;
    agent.session.append('decision/settled', {
      id: record.id,
      turn,
      outcome: 'error',
      reason: 'human_decision_stale'
    });
    return { turn, continuing: false, waiting: false };
  }
  if (resolved.outcome?.status === 'pending') return { turn, continuing: false, waiting: true };
  signal.throwIfAborted();
  const choice = resolved.outcome?.status === 'resolved' ? resolved.outcome.choice : undefined;
  let continuing = choice === 'continue' || choice === 'replan' || choice === 'retry';
  let failure = `human_decision_${choice ?? resolved.outcome?.status ?? 'unresolved'}`;
  if (continuing) {
    const prior = service
      .records(agent.session)
      .filter(
        (item) =>
          item.id !== record.id &&
          item.request.point === record.request.point &&
          item.applied &&
          ['continue', 'retry', 'replan'].includes(item.applied.choice)
      );
    if (prior.length >= resolved.binding.policy.maxContinuations) {
      continuing = false;
      failure = 'human_decision_continuation_limit';
    }
  }
  if (continuing) {
    agent.inbox.append(
      'next-step',
      createUserMessage({
        source: { kind: 'decision', decisionId: record.id },
        content: [
          {
            type: 'text',
            text:
              choice === 'retry'
                ? 'The authorized human selected a model retry. Continue from the saved failure; current permissions and retry budgets still apply.'
                : 'The authorized human requested further work. Review the saved results and unfinished requirements. Do not repeat completed external actions.'
          }
        ]
      })
    );
  }
  agent.session.append('decision/settled', {
    id: record.id,
    turn,
    outcome: continuing ? 'continued' : choice === 'complete' ? 'completed' : 'error',
    ...(!continuing && choice !== 'complete' ? { reason: failure } : {})
  });
  if (resolved.outcome?.status === 'resolved')
    await applyLoopDecision(agent.ctx, agent.session, resolved, resolved.outcome.choice);
  return { turn, continuing, waiting: false };
}
