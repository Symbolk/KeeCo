import { describe, expect, it, vi } from 'vitest';
import type { ContextSection } from '@keeco/session';
import {
  createSessionAutoCompaction,
  sessionCompactionPlan,
  type SessionAutoCompactionInput
} from '../packages/execution-plane/src/session-auto-compaction.js';

const section = (seq: number, role: ContextSection['role'], text: string): ContextSection => ({
  seq,
  role,
  text,
  sourceItemId: `item:${seq}`,
  inputId: null,
  runId: null,
  adoptedByRequest: null
});
function input(sections: ContextSection[]): SessionAutoCompactionInput {
  return {
    snapshot: {
      sections,
      digest: 'source',
      accounting: {
        inputs: { included: 0, droppedByBudget: 0 },
        agent: { included: 0, droppedByBudget: 0 },
        notices: 0,
        summaries: 0,
        compactedThroughSeq: 0
      }
    },
    principal: {
      tenantId: 'tenant',
      subject: { kind: 'user', id: 'user' }
    } as SessionAutoCompactionInput['principal'],
    model: {
      identifier: 'model',
      modelCatalogId: 'catalog',
      semanticDigest: 'sealed'
    } as SessionAutoCompactionInput['model'],
    prompt: '继续当前任务',
    sessionId: 'session',
    validate: vi.fn(async () => {}),
    persist: vi.fn(async () => {})
  };
}
const capacity = async () => ({
  modelId: 'catalog',
  routeId: 'route',
  protocol: 'openai.chat',
  upstreamModelId: 'model',
  contextWindowTokens: 32_768,
  maxOutputTokens: 8_192
});
const history = () => [
  section(1, 'input', '创建智能体'),
  section(2, 'notice', '实际测试失败；草稿 draft-id；'.repeat(5000)),
  section(3, 'input', '只修复失败的智能体'),
  section(4, 'agent', '尚未发布')
];

describe('session automatic compaction', () => {
  it('defers a competing process without another inference call', async () => {
    const call = vi.fn();
    const release = vi.fn();
    const query = vi.fn(async () => ({ rows: [{ acquired: false }] }));
    const pool = { connect: async () => ({ query, release }) } as never;
    expect(await createSessionAutoCompaction(call, capacity, pool)(input(history()))).toEqual({
      pending: true
    });
    expect(call).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });
  it('holds the session lock through persistence and releases it on model failure', async () => {
    const operations: string[] = [];
    const pool = {
      connect: async () => ({
        query: async (sql: string) => {
          operations.push(sql.includes('try_advisory') ? 'lock' : 'unlock');
          return { rows: [{ acquired: true }] };
        },
        release: () => {
          operations.push('release');
        }
      })
    } as never;
    const request = input(history());
    request.persist = async () => {
      operations.push('persist');
    };
    await createSessionAutoCompaction(
      async () => ({ content: '未发布，草稿保留。', modelFingerprint: 'sealed' }),
      capacity,
      pool
    )(request);
    expect(operations).toEqual(['lock', 'persist', 'unlock', 'release']);
    operations.length = 0;
    await expect(
      createSessionAutoCompaction(
        async () => {
          throw new Error('provider failed');
        },
        capacity,
        pool
      )(request)
    ).rejects.toThrow('provider failed');
    expect(operations).toEqual(['lock', 'unlock', 'release']);
  });
  it('skips compaction when the window cannot plan safely instead of refusing the input', async () => {
    const call = vi.fn();
    const tiny = async () => ({
      modelId: 'catalog',
      routeId: 'route',
      protocol: 'openai.chat',
      upstreamModelId: 'model',
      contextWindowTokens: 4_096,
      maxOutputTokens: 4_096
    });
    // run-14 lesson: a throw here becomes a TERMINAL refusal of the user's
    // input, and retrying can never succeed — the history only grows.
    expect(await createSessionAutoCompaction(call, tiny)(input(history()))).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
  it('skips compaction when the history exceeds the 64-chunk pass bound', async () => {
    const call = vi.fn();
    const huge = [
      section(1, 'input', '创建智能体'),
      section(2, 'notice', 'x'.repeat(600_000)),
      section(3, 'input', '继续当前任务')
    ];
    expect(await createSessionAutoCompaction(call, capacity)(input(huge))).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
  it('leaves small histories intact and preserves the latest complete turn in large histories', () => {
    expect(sessionCompactionPlan([section(1, 'input', '你好')], 32_768, '继续')).toBeNull();
    const plan = sessionCompactionPlan(history(), 32_768, '继续')!;
    expect(plan.throughSeq).toBe(2);
    expect(plan.covered.map((s) => s.seq)).toEqual([1, 2]);
  });
  it('does not silently discard media or compact an only turn', () => {
    expect(sessionCompactionPlan(history().slice(0, 2), 32_768, '')).toBeNull();
    const sections = history();
    sections[1] = { ...sections[1]!, contentParts: [{ type: 'image', url: 'test' }] as never };
    expect(sessionCompactionPlan(sections, 32_768, '')).toBeNull();
  });
  it('includes inherited fork history and an existing summary at event zero', () => {
    const sections = [section(0, 'summary', '原有目标和失败事实'), ...history()];
    expect(sessionCompactionPlan(sections, 32_768, '')!.covered[0]?.text).toBe(
      '原有目标和失败事实'
    );
  });
  it('chunks all historical text, pins the model and principal, and keeps summaries untrusted', async () => {
    const call = vi.fn(async () => ({
      content: '智能体测试失败，待修复；草稿 draft-id，未发布。',
      modelFingerprint: 'sealed'
    }));
    const request = input(history());
    const original = structuredClone(request.snapshot);
    const result = await createSessionAutoCompaction(call, capacity)(request);
    expect(result).toMatchObject({ throughSeq: 2, modelId: 'catalog' });
    expect(call.mock.calls.length).toBeGreaterThan(1);
    const calls = call.mock.calls as unknown as Array<
      [
        Parameters<
          ReturnType<
            typeof import('../packages/execution-plane/src/model-governance.js').createGovernedAdHocModelCall
          >
        >[0]
      ]
    >;
    const assembled = calls
      .map(([args]) => {
        expect(args.expectedModelFingerprint).toBe('sealed');
        expect(args.modelCatalogId).toBe('catalog');
        expect(args.generate.callBudget?.outputReservationTokens).toBe(8192);
        expect(args.tenantId).toBe('tenant');
        expect(args.userId).toBe('user');
        expect(args.generate.tools).toEqual([]);
        expect(args.generate.auditRequestId).toMatch(/^[0-9a-f-]{36}$/);
        const content = (args.generate.transcript[0] as { content: string }).content;
        expect(Buffer.byteLength(content)).toBeLessThan(16_384);
        return JSON.parse(content).history as string;
      })
      .join('');
    expect(assembled).toBe(
      history()
        .slice(0, 2)
        .map((s) => JSON.stringify(s) + '\n')
        .join('')
    );
    expect(request.snapshot).toEqual(original);
    expect(request.validate).toHaveBeenCalled();
  });
  it('stops before model dispatch when source authorization changes', async () => {
    const call = vi.fn();
    const request = input(history());
    request.validate = async () => {
      throw new Error('revoked');
    };
    await expect(createSessionAutoCompaction(call, capacity)(request)).rejects.toThrow('revoked');
    expect(call).not.toHaveBeenCalled();
  });
  it('does not persist an empty or tool-calling summary', async () => {
    for (const response of [{ content: '' }, { content: '摘要', toolCalls: [{ id: 'call' }] }]) {
      const call = vi.fn(async () => ({ ...response, modelFingerprint: 'sealed' })) as never;
      await expect(createSessionAutoCompaction(call, capacity)(input(history()))).rejects.toThrow(
        '有效摘要'
      );
    }
  });
});
