import { describe, expect, it } from 'vitest';
import {
  canAdvanceBranch,
  canTransitionOuter,
  canonicalizeAgents,
  checkAddParticipant,
  commandAllowed,
  innerIdempotencyKey,
  isRetryableFailure,
  isTerminalOuter,
  isWaitingStatus,
  joinBranchOutputs,
  mergeBranches,
  requestDigest,
  validMessageContent
} from './helpers/retired-collaboration/index.js';

describe('outer run state machine', () => {
  it('follows the baseline lifecycle', () => {
    for (const [from, to] of [
      ['received', 'planning'],
      ['planning', 'queued'],
      ['queued', 'running'],
      ['running', 'succeeded'],
      ['running', 'waiting_input'],
      ['waiting_input', 'running'],
      ['running', 'paused'],
      ['paused', 'running'],
      ['running', 'interrupted'],
      ['interrupted', 'received'],
      ['running', 'cancelling'],
      ['cancelling', 'cancelled'],
      // retry rebirth edges from the retryable terminals
      ['failed', 'received'],
      ['partial', 'received'],
      ['cancelled', 'received'],
      // inner-authority convergence from any state holding an active run
      ['queued', 'succeeded'],
      ['waiting_input', 'failed'],
      ['paused', 'succeeded']
    ] as const) {
      expect(canTransitionOuter(from, to), `${from} -> ${to}`).toBe(true);
    }
    for (const [from, to] of [
      ['succeeded', 'running'],
      ['succeeded', 'received'],
      ['failed', 'running'],
      ['failed', 'planning'],
      ['received', 'running'],
      ['interrupted', 'running'],
      ['planning', 'running']
    ] as const) {
      expect(canTransitionOuter(from, to), `${from} -/-> ${to}`).toBe(false);
    }
  });

  it('marks exactly the four terminal states', () => {
    for (const status of ['succeeded', 'partial', 'failed', 'cancelled']) {
      expect(isTerminalOuter(status as never)).toBe(true);
    }
    for (const status of [
      'received',
      'planning',
      'queued',
      'running',
      'waiting_input',
      'paused',
      'interrupted',
      'cancelling'
    ]) {
      expect(isTerminalOuter(status as never)).toBe(false);
    }
  });

  it('enforces the command precondition matrix', () => {
    // cancel works on any non-terminal state, including cancelling (idempotent)
    expect(commandAllowed('cancel', 'running').allowed).toBe(true);
    expect(commandAllowed('cancel', 'cancelling').allowed).toBe(true);
    expect(commandAllowed('cancel', 'succeeded').allowed).toBe(false);
    // interrupt is refused once cancellation owns the run
    expect(commandAllowed('interrupt', 'running').allowed).toBe(true);
    expect(commandAllowed('interrupt', 'cancelling').reason).toBe('already-cancelling');
    // resume only from interrupted; retry only from the retryable terminals
    expect(commandAllowed('resume', 'interrupted').allowed).toBe(true);
    expect(commandAllowed('resume', 'running').reason).toBe('not-interrupted');
    expect(commandAllowed('retry', 'failed').allowed).toBe(true);
    expect(commandAllowed('retry', 'partial').allowed).toBe(true);
    expect(commandAllowed('retry', 'cancelled').allowed).toBe(true);
    expect(commandAllowed('retry', 'running').reason).toBe('not-retryable-status');
    expect(commandAllowed('retry', 'succeeded').reason).toBe('run-terminal');
    // pause/continue pair on running/paused
    expect(commandAllowed('pause', 'running').allowed).toBe(true);
    expect(commandAllowed('pause', 'waiting_input').reason).toBe('not-running');
    expect(commandAllowed('continue', 'paused').allowed).toBe(true);
    expect(commandAllowed('continue', 'running').reason).toBe('not-paused');
  });

  it('classifies failure retryability', () => {
    expect(isRetryableFailure('model_unavailable')).toBe(true);
    expect(isRetryableFailure('internal_error')).toBe(true);
    expect(isRetryableFailure('budget_exhausted')).toBe(false);
    expect(isRetryableFailure('unknown_side_effect')).toBe(false);
    expect(isRetryableFailure('auth_invalid')).toBe(false);
    expect(isRetryableFailure('config_invalid')).toBe(false);
    expect(isRetryableFailure('quota_exceeded')).toBe(false);
    expect(isRetryableFailure('payload_invalid')).toBe(false);
  });
});

describe('participant admission rules', () => {
  const base = {
    collaborationId: 'colb_x',
    actorType: 'human' as const,
    actorId: 'user-1'
  };

  it('lets humans invite anyone', () => {
    expect(
      checkAddParticipant({
        ...base,
        principalType: 'agent',
        principalId: 'a1',
        role: 'contributor',
        participantScope: 'plan'
      }).allowed
    ).toBe(true);
  });

  it('restricts agent adds to agent/contributor/task with a reason', () => {
    const agent = { ...base, actorType: 'agent' as const, actorId: 'agent-1' };
    expect(
      checkAddParticipant({
        ...agent,
        principalType: 'human',
        principalId: 'u2',
        role: 'contributor',
        participantScope: 'task',
        reason: 'needs review'
      }).reason
    ).toBe('agent-can-only-add-agent');
    expect(
      checkAddParticipant({
        ...agent,
        principalType: 'agent',
        principalId: 'a2',
        role: 'reviewer',
        participantScope: 'task',
        reason: 'needs review'
      }).reason
    ).toBe('agent-adds-contributor-only');
    expect(
      checkAddParticipant({
        ...agent,
        principalType: 'agent',
        principalId: 'a2',
        role: 'contributor',
        participantScope: 'plan',
        reason: 'needs review'
      }).reason
    ).toBe('agent-adds-at-task-scope');
    expect(
      checkAddParticipant({
        ...agent,
        principalType: 'agent',
        principalId: 'a2',
        role: 'contributor',
        participantScope: 'task'
      }).reason
    ).toBe('agent-add-requires-reason');
    expect(
      checkAddParticipant({
        ...agent,
        principalType: 'agent',
        principalId: 'a2',
        role: 'contributor',
        participantScope: 'task',
        reason: 'parallel work'
      }).allowed
    ).toBe(true);
  });
});

describe('message content bounds', () => {
  it('rejects empty and over-limit content', () => {
    expect(validMessageContent('')).toBe(false);
    expect(validMessageContent('hello')).toBe(true);
    expect(validMessageContent('x'.repeat(65_537))).toBe(false);
  });
});

describe('request digest and inner keys', () => {
  const base = {
    tenantId: 'tenant-a',
    workspaceId: 'ws-1',
    collaborationId: 'colb_one',
    prompt: 'same words'
  };

  it('changes when the collaboration or agent set changes, not when agent order does', () => {
    const original = requestDigest({ ...base, agents: ['planner', 'coder'] });
    expect(requestDigest({ ...base, agents: ['coder', 'planner'] })).toBe(original);
    expect(requestDigest({ ...base, agents: ['planner', 'reviewer'] })).not.toBe(original);
    expect(
      requestDigest({ ...base, collaborationId: 'colb_two', agents: ['planner', 'coder'] })
    ).not.toBe(original);
    expect(
      requestDigest({ ...base, prompt: 'other words', agents: ['planner', 'coder'] })
    ).not.toBe(original);
    expect(canonicalizeAgents(['b', 'a'])).toEqual(['a', 'b']);
  });

  it('scopes inner idempotency keys to the collaboration', () => {
    expect(innerIdempotencyKey('colb_one', 'key', 1)).toBe('colb_one:key:a1');
    expect(innerIdempotencyKey('colb_one', 'key', 1, 0)).toBe('colb_one:key:a1:b0');
    expect(innerIdempotencyKey('colb_two', 'key', 1, 0)).not.toBe(
      innerIdempotencyKey('colb_one', 'key', 1, 0)
    );
  });
});

describe('branch merge and join', () => {
  it('advances branch status and keeps inner ids under CAS merge', () => {
    expect(canAdvanceBranch('queued', 'running')).toBe(true);
    expect(canAdvanceBranch('succeeded', 'failed')).toBe(false);
    expect(isWaitingStatus('waiting_input')).toBe(true);
    const merged = mergeBranches(
      [
        { agentId: 'a', innerRunId: 'run_1', status: 'queued' },
        { agentId: 'b', innerRunId: null, status: 'queued' }
      ],
      [
        { agentId: 'a', innerRunId: 'run_1', status: 'succeeded', output: 'done-a' },
        { agentId: 'b', innerRunId: 'run_2', status: 'queued' }
      ]
    );
    expect(merged[0]).toMatchObject({ status: 'succeeded', output: 'done-a', innerRunId: 'run_1' });
    expect(merged[1]).toMatchObject({ innerRunId: 'run_2', status: 'queued' });
  });

  it('joins mixed branch outputs as partial rather than a repeated prompt', () => {
    const join = joinBranchOutputs([
      { agentId: 'a', innerRunId: 'r1', status: 'succeeded', output: 'plan' },
      { agentId: 'b', innerRunId: 'r2', status: 'failed', output: null }
    ]);
    expect(join.kind).toBe('partial');
    expect(join.items.map((item) => item.agentId)).toEqual(['a', 'b']);
  });
});
