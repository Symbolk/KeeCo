// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  agentExecutionsApi,
  ApiError,
  type AgentExecutionObservationView,
  type AgentExecutionView
} from '@tlaic/shared/api';
import { answerFromAgentResult, createNativeAgentRuntime } from './nativeAgentRuntime';

vi.mock('@tlaic/shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/api')>();
  return {
    ...actual,
    agentExecutionsApi: {
      trigger: vi.fn(),
      get: vi.fn(),
      getResult: vi.fn(),
      getObservation: vi.fn(),
      cancel: vi.fn()
    }
  };
});

const executionFixture = (overrides: Partial<AgentExecutionView> = {}): AgentExecutionView => ({
  id: 'exec-1',
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  runtimeRevisionId: 'rev-1',
  runtimeAuthority: 'production',
  runtimeRevisionDigest: 'sha256:rr',
  agentPlanDigest: 'sha256:plan',
  triggerId: 'trigger-1',
  triggerKind: 'conversation',
  runtimeSessionId: 'session-1',
  conversationId: 'conv-1',
  status: 'succeeded',
  failureCode: '',
  deadline: '2026-08-16T00:00:00Z',
  attemptCount: 1,
  maxAttempts: 3,
  version: 1,
  createdAt: '2026-08-16T00:00:00Z',
  updatedAt: '2026-08-16T00:00:00Z',
  ...overrides
});

function observationFixture(): AgentExecutionObservationView {
  return {
    execution: executionFixture(),
    operations: [
      {
        id: 'op-model',
        sequence: 1,
        turn: 1,
        kind: 'model_call',
        status: 'succeeded',
        requestDigest: 'sha256:req',
        resultDigest: 'sha256:res',
        hasResult: true
      },
      {
        id: 'op-skill',
        sequence: 2,
        turn: 1,
        kind: 'skill_call',
        status: 'succeeded',
        operation: 'skill_read',
        skillKey: 'tl-claw.weekly-digest',
        skillPath: 'references/format.md',
        requestDigest: 'sha256:req2',
        hasResult: true
      }
    ]
  };
}

const launchContext = {
  targetKind: 'installation' as const,
  installationId: 'install-1',
  agentId: 'agent-1',
  environmentId: 'env-1',
  deploymentRevisionId: 'dep-1',
  deploymentRevisionDigest: 'sha256:dep',
  runtimeRevisionId: 'rev-1',
  runtimeRevisionDigest: 'sha256:rr',
  executionMode: 'platform' as const,
  runtimeSessionId: 'session-1',
  conversationId: 'conv-1',
  triggerId: 'trigger-1',
  triggerKind: 'conversation' as const
};

afterEach(() => {
  vi.mocked(agentExecutionsApi.trigger).mockReset();
  vi.mocked(agentExecutionsApi.get).mockReset();
  vi.mocked(agentExecutionsApi.getResult).mockReset();
  vi.mocked(agentExecutionsApi.getObservation).mockReset();
  vi.mocked(agentExecutionsApi.cancel).mockReset();
});

describe('nativeAgentRuntime', () => {
  it('shows the model answer without rewriting it', () => {
    expect(answerFromAgentResult({ answer: '原样输出：本周完成三项工作。' })).toBe(
      '原样输出：本周完成三项工作。'
    );
    expect(answerFromAgentResult({ output: '原样输出：审批通过。' })).toBe('原样输出：审批通过。');
  });

  it('projects the observation transcript with skill attribution for onProcess callers', async () => {
    vi.mocked(agentExecutionsApi.trigger).mockResolvedValue(executionFixture());
    vi.mocked(agentExecutionsApi.get).mockResolvedValue(executionFixture());
    vi.mocked(agentExecutionsApi.getObservation).mockResolvedValue(observationFixture());
    vi.mocked(agentExecutionsApi.getResult).mockResolvedValue({
      executionId: 'exec-1',
      payload: { answer: '周报已生成。' }
    });

    const runtime = createNativeAgentRuntime(launchContext);
    const onProcess = vi.fn();
    const result = await runtime.execute({
      prompt: '生成本周周报',
      signal: new AbortController().signal,
      onProcess
    });

    expect(agentExecutionsApi.getObservation).toHaveBeenCalledWith('exec-1');
    expect(onProcess).toHaveBeenCalledTimes(1);
    const steps = onProcess.mock.calls[0]![0];
    const skillStep = steps.find((step: { kind: string }) => step.kind === 'skill_call');
    expect(skillStep.detail).toContain('tl-claw.weekly-digest');
    expect(skillStep.detail).toContain('references/format.md');
    // The transcript projects attribution only; the path never leaks the body.
    expect(skillStep.detail).not.toContain('SKILL.md 正文');
    expect(result.content).toBe('周报已生成。');
    expect(result.process?.length).toBeGreaterThan(0);
  });

  it('keeps the answer when the observation read fails', async () => {
    vi.mocked(agentExecutionsApi.trigger).mockResolvedValue(executionFixture());
    vi.mocked(agentExecutionsApi.get).mockResolvedValue(executionFixture());
    vi.mocked(agentExecutionsApi.getObservation).mockRejectedValue(
      new ApiError(500, 'observation unavailable')
    );
    vi.mocked(agentExecutionsApi.getResult).mockResolvedValue({
      executionId: 'exec-1',
      payload: { answer: '仍然返回了回答。' }
    });

    const runtime = createNativeAgentRuntime(launchContext);
    const onProcess = vi.fn();
    const result = await runtime.execute({
      prompt: '继续',
      signal: new AbortController().signal,
      onProcess
    });

    expect(onProcess).not.toHaveBeenCalled();
    expect(result.content).toBe('仍然返回了回答。');
    expect(result.process).toBeUndefined();
  });
});
