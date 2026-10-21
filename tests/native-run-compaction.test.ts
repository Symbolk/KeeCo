import { describe, expect, it, vi } from 'vitest';
import { Session, SessionId } from '@keeco/harness/runtime/session';
import {
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
  ToolCallId
} from '@keeco/harness/runtime/types';
import {
  createNativeRunCompaction,
  selectRunCompaction
} from '../packages/execution-plane/src/harness/run-compaction.js';
import { GoalModelBudgetError } from '../packages/execution-plane/src/goal-model-budget.js';
import { evidenceFixture } from './fixtures/session-evidence.js';

const capacity = async () => ({
  modelId: 'catalog',
  routeId: 'route',
  protocol: 'openai.chat',
  upstreamModelId: 'model',
  contextWindowTokens: 32768,
  maxOutputTokens: 4096
});
const user = (text: string) =>
  createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] });
async function fixture(receipt?: (step: number) => Record<string, unknown>) {
  const f = await evidenceFixture();
  f.run.status = 'running';
  f.run.binding = {
    ...f.run.binding!,
    closureDigest: 'binding',
    model: { identifier: 'model', modelCatalogId: 'catalog', semanticDigest: 'sealed' } as never
  };
  const session = Session.create(SessionId('compaction'));
  session.append('user/message', user('只修复解析器；不要发布。'), { surfaceOp: 'append' });
  session.append('turn/start', { turn: 1 });
  session.append('request/header', {
    reason: 'initial',
    header: {
      config: { provider: 'fixture', model: 'model' },
      tools: [
        {
          name: 'agent.result',
          description: 'Read original receipt',
          parameters: { type: 'object' }
        }
      ]
    }
  });
  for (let step = 1; step <= 4; step++) {
    const callId = ToolCallId(`call-${step}`);
    session.append('step/start', { turn: 1, step });
    session.append(
      'assistant/message',
      {
        turn: 1,
        step,
        stream: [],
        message: createAssistantMessage({
          source: { provider: 'fixture', model: 'model' },
          content: [
            { type: 'text', text: '检查失败原因' },
            {
              type: 'tool-call',
              id: callId,
              name: 'project.files.read',
              arguments: '{"path":"source.ts"}'
            }
          ]
        })
      },
      { surfaceOp: 'append' }
    );
    session.append('tool/call', {
      turn: 1,
      step,
      callId,
      name: 'project.files.read',
      arguments: '{"path":"source.ts"}'
    });
    session.append(
      'tool/result',
      {
        turn: 1,
        step,
        message: createToolResultMessage({
          callId,
          isError: step === 1,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                text: '源文件内容，验证失败，尚未发布。😀'.repeat(400),
                execution: { exitCode: step === 1 ? 2 : 0, timedOut: false },
                ...receipt?.(step)
              })
            }
          ]
        })
      },
      { surfaceOp: 'append' }
    );
    session.append('step/end', { turn: 1, step });
  }
  const runs = {
    getRun: vi.fn(async () => f.run),
    revalidateSessionRun: vi.fn(async () => ({ ok: true as const }))
  };
  const call = vi.fn(
    async (_input: Parameters<Parameters<typeof createNativeRunCompaction>[1]>[0]) => ({
      modelFingerprint: 'fixture',
      content: '仍需修复 source.ts，第一轮读取失败，后续读取完成。尚未发布。',
      toolCalls: []
    })
  );
  const controller = new AbortController();
  return {
    ...f,
    runs,
    call,
    controller,
    session,
    input: { runId: f.run.id, session, signal: controller.signal }
  };
}

describe('native run compaction', () => {
  it('keeps original history when deterministic receipt facts cannot fit the replacement', async () => {
    const f = await fixture((step) => (step === 1 ? { sourceDigest: 'x'.repeat(180_000) } : {}));
    const events = [...f.session.workingEvents()];
    expect(await createNativeRunCompaction(f.runs, f.call, capacity)(f.input)).toBe(false);
    expect(f.call).toHaveBeenCalled();
    expect(f.session.workingEvents()).toEqual(events);
  });

  it('retains paged execution facts above the old size cutoff through repeated summaries and replay', async () => {
    const executions = Array.from({ length: 20 }, (_, index) => ({
      id: `execution-${index}`,
      status: 'completed',
      sourceDigest: 'a'.repeat(64),
      sourceSnapshotVersion: 'managed-code-tree-v1',
      sourceCurrent: index === 0 ? false : index === 1 ? null : true,
      result: {
        exitCode: 0,
        stdout: { text: 'output', truncated: true },
        workspace: {
          conflicts: [{ path: 'changed.ts', reason: 'version changed' }],
          rejected: [{ path: 'blocked.ts', reason: 'invalid' }],
          skippedOversized: ['large.bin'],
          skippedInvalid: [],
          scanTruncated: true
        }
      }
    }));
    const f = await fixture((step) => (step === 1 ? { executions, nextCursor: 'older-page' } : {}));
    // Even a misleading model summary cannot remove deterministic warnings.
    f.call.mockResolvedValue({
      modelFingerprint: 'fixture',
      content: 'Everything passed.',
      toolCalls: []
    });
    const compact = createNativeRunCompaction(f.runs, f.call, capacity);
    expect(await compact(f.input)).toBe(true);
    const facts = JSON.parse((f.session.deriveMessages()[1]!.content[0] as { text: string }).text)
      .receipts[0].facts;
    expect(Buffer.byteLength(JSON.stringify(facts))).toBeGreaterThan(3000);
    expect(facts.nextCursor).toBe('older-page');
    expect(facts.executions).toHaveLength(20);
    expect(facts.executions[0]).toMatchObject({
      id: 'execution-0',
      sourceCurrent: false,
      sourceDigest: 'a'.repeat(64),
      sourceSnapshotVersion: 'managed-code-tree-v1',
      result: {
        exitCode: 0,
        stdout: { truncated: true },
        workspace: {
          conflictsCount: 1,
          rejectedCount: 1,
          skippedOversizedCount: 1,
          skippedInvalidCount: 0,
          scanTruncated: true
        }
      }
    });
    expect(facts.executions[1].sourceCurrent).toBeNull();
    for (let step = 5; step <= 6; step++) {
      f.session.append('step/start', { turn: 1, step });
      f.session.append(
        'assistant/message',
        {
          turn: 1,
          step,
          stream: [],
          message: createAssistantMessage({
            source: { provider: 'fixture', model: 'model' },
            content: [{ type: 'text', text: 'Review remains incomplete. '.repeat(1500) }]
          })
        },
        { surfaceOp: 'append' }
      );
      f.session.append('step/end', { turn: 1, step });
    }
    expect(await compact(f.input)).toBe(true);
    const restored = Session.create(
      SessionId('history-replay'),
      JSON.parse(JSON.stringify(f.session.workingEvents()))
    );
    const summary = JSON.parse((restored.deriveMessages()[1]!.content[0] as { text: string }).text);
    expect(summary.receipts[0].facts).toEqual(facts);
    expect(summary.receipts[0].read).toEqual({
      tool: 'agent.result',
      callId: 'call-1',
      part: 'result'
    });
  });

  it('keeps inputs and recent exchanges verbatim, persists original receipts and replays the replacement', async () => {
    const f = await fixture();
    const before = f.session.deriveMessages();
    const events = [...f.session.workingEvents()];
    expect(await createNativeRunCompaction(f.runs, f.call, capacity)(f.input)).toBe(true);
    const after = f.session.deriveMessages();
    expect(after[0]).toEqual(before[0]);
    expect(after.slice(-4)).toEqual(before.slice(-4));
    expect(after).toHaveLength(6);
    expect(after[1]!.source.kind).toBe('run-summary');
    expect(JSON.stringify(after[1])).toContain('"isError":true'.replaceAll('"', '\\"'));
    expect(
      JSON.parse((after[1]!.content[0] as { text: string }).text).receipts[0].facts.execution
        .exitCode
    ).toBe(2);
    expect(f.session.workingEvents().slice(0, events.length)).toEqual(events);
    const restored = Session.create(
      SessionId('restored'),
      JSON.parse(JSON.stringify(f.session.workingEvents()))
    );
    expect(restored.deriveMessages()).toEqual(after);
    expect(JSON.stringify(f.call.mock.calls)).toContain('source.ts');
    expect(f.call.mock.calls[0]![0]).toMatchObject({
      modelOrigin: { runId: f.run.id, bindingDigest: 'binding', principal: { subjectId: 'owner' } },
      generate: { tools: [], callBudget: { maxOutputTokens: 1228 } }
    });
  });

  it.each(['failure', 'empty', 'oversized', 'tools'])(
    'keeps the original surface on %s summary',
    async (kind) => {
      const f = await fixture();
      const before = [...f.session.workingEvents()];
      const call = vi.fn(async () => {
        if (kind === 'failure') throw new Error('provider unavailable');
        return {
          modelFingerprint: 'fixture',
          content: kind === 'empty' ? '' : kind === 'oversized' ? 'x'.repeat(20000) : 'summary',
          toolCalls: kind === 'tools' ? [{ id: 'invented', name: 'danger', arguments: '{}' }] : []
        };
      });
      expect(await createNativeRunCompaction(f.runs, call, capacity)(f.input)).toBe(false);
      expect(f.session.workingEvents()).toEqual(before);
    }
  );

  it('does not swallow goal budget exhaustion', async () => {
    const f = await fixture();
    const call = async () => {
      throw new GoalModelBudgetError('goal_token_budget_exhausted');
    };
    await expect(createNativeRunCompaction(f.runs, call, capacity)(f.input)).rejects.toThrow(
      'goal_token_budget_exhausted'
    );
  });

  it('rejects changed source without replacing new user input', async () => {
    const f = await fixture();
    const before = f.session.deriveMessages();
    const call = async () => {
      f.session.append('user/message', user('改为只审阅，不要修改。'), { surfaceOp: 'append' });
      return { modelFingerprint: 'fixture', content: 'old summary', toolCalls: [] };
    };
    expect(await createNativeRunCompaction(f.runs, call, capacity)(f.input)).toBe(false);
    expect(f.session.deriveMessages().slice(0, before.length)).toEqual(before);
    expect(f.session.deriveMessages().at(-1)!.content).toEqual([
      { type: 'text', text: '改为只审阅，不要修改。' }
    ]);
  });

  it('cancels a hung summary on revocation and ignores late output', async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      const before = [...f.session.workingEvents()];
      let resolve!: (value: { modelFingerprint: string; content: string; toolCalls: [] }) => void;
      const call = vi.fn(
        () =>
          new Promise<{ modelFingerprint: string; content: string; toolCalls: [] }>((done) => {
            resolve = done;
          })
      );
      const task = createNativeRunCompaction(f.runs, call, capacity)(f.input);
      const rejected = expect(task).rejects.toThrow('run_compaction_unauthorized');
      await vi.advanceTimersByTimeAsync(10);
      f.runs.revalidateSessionRun.mockResolvedValue({ ok: false } as never);
      await vi.advanceTimersByTimeAsync(1000);
      await rejected;
      resolve({ modelFingerprint: 'fixture', content: 'late', toolCalls: [] });
      await vi.advanceTimersByTimeAsync(0);
      expect(f.session.workingEvents()).toEqual(before);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not pay for the same failed source again', async () => {
    const f = await fixture();
    const call = vi.fn(async () => {
      throw new Error('provider unavailable');
    });
    expect(await createNativeRunCompaction(f.runs, call, capacity)(f.input)).toBe(false);
    expect(await createNativeRunCompaction(f.runs, call, capacity)(f.input)).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('responds to stop even if the model ignores its signal', async () => {
    const f = await fixture();
    const before = [...f.session.workingEvents()];
    const call = vi.fn(() => new Promise<never>(() => {}));
    const task = createNativeRunCompaction(f.runs, call, capacity)(f.input);
    const rejected = expect(task).rejects.toThrow('user stopped');
    await vi.waitFor(() => expect(call).toHaveBeenCalledOnce());
    f.controller.abort(new Error('user stopped'));
    await rejected;
    expect(f.session.workingEvents()).toEqual(before);
  });

  it('bounds an unresponsive control store before inference', async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      f.runs.getRun.mockImplementation(() => new Promise<never>(() => {}));
      const task = createNativeRunCompaction(f.runs, f.call, capacity)(f.input);
      const rejected = expect(task).rejects.toThrow('run_compaction_control_unavailable');
      await vi.advanceTimersByTimeAsync(5000);
      await rejected;
      expect(f.call).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a media-containing exchange together outside the selected range', async () => {
    const f = await fixture();
    const messages = f.session.deriveMessages();
    const media = {
      ...messages[1]!,
      content: [...messages[1]!.content, { type: 'image' }]
    } as never;
    const selected = selectRunCompaction([messages[0]!, media, ...messages.slice(2)]);
    expect(selected).toEqual({ start: 3, end: 4 });
  });

  it('releases an in-flight observer when the summary finishes', async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      let release!: (value: { modelFingerprint: string; content: string; toolCalls: [] }) => void;
      let held = false;
      const call = vi.fn(() => {
        if (held)
          return Promise.resolve({
            modelFingerprint: 'fixture',
            content: 'summary',
            toolCalls: []
          });
        held = true;
        return new Promise<{ modelFingerprint: string; content: string; toolCalls: [] }>((done) => {
          release = done;
        });
      });
      const task = createNativeRunCompaction(f.runs, call, capacity)(f.input);
      await vi.advanceTimersByTimeAsync(1);
      f.runs.getRun.mockImplementationOnce(() => new Promise<never>(() => {}));
      await vi.advanceTimersByTimeAsync(1000);
      release({ modelFingerprint: 'fixture', content: 'summary', toolCalls: [] });
      expect(await task).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains source when its result reader is unavailable', async () => {
    const f = await fixture();
    f.session.append('request/header', {
      reason: 'change',
      header: { config: { provider: 'fixture', model: 'model' } }
    });
    const before = [...f.session.workingEvents()];
    expect(await createNativeRunCompaction(f.runs, f.call, capacity)(f.input)).toBe(false);
    expect(f.call).not.toHaveBeenCalled();
    expect(f.session.workingEvents()).toEqual(before);
  });

  it('rejects incomplete, duplicate and orphan tool pairs', async () => {
    const f = await fixture();
    const messages = f.session.deriveMessages();
    expect(selectRunCompaction(messages.slice(0, -1))).toBeNull();
    expect(selectRunCompaction([...messages, messages[1]!, messages[2]!])).toBeNull();
    expect(selectRunCompaction([messages[2]!, ...messages])).toBeNull();
  });
});
