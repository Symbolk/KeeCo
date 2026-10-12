/** Prepared for unified verification: real ToolRuntime and bridge, no substitute dispatch loop. */
import { describe, expect, it } from 'vitest';
import {
  AgentRunBridge,
  HarnessBootstrap,
  defineNativeToolDefinitions
} from '@keeco/execution-plane';
import { createUserMessage } from '@keeco/harness/runtime/types';
import type { ToolDefinition, ToolRuntime } from '@keeco/harness/runtime/tools';
import {
  FixtureSessionTable,
  MemoryRunLedger,
  createMemoryPersistencePlugin,
  fixtureResolver
} from './fixtures/dsh-run-path/helpers.js';

async function fixture() {
  const table = new FixtureSessionTable();
  const ledger = new MemoryRunLedger({ table });
  ledger.seedRun('tool-run');
  const host = new HarnessBootstrap({ role: 'api', ownerId: 'tool-test' });
  const generation = await host.mount({
    role: 'api',
    ownerId: 'tool-test',
    publicationId: 'tool-pub',
    entries: [{ id: 'persistence', name: 'tool-persistence' }],
    moduleResolver: fixtureResolver(
      new Map([['tool-persistence', createMemoryPersistencePlugin('tool-persistence', [], table)]])
    )
  });
  const bridge = new AgentRunBridge(generation, ledger);
  const run = await bridge.start({
    ownership: {
      tenantId: 'tenant',
      conversationId: 'conversation',
      runId: 'tool-run',
      runtimeSessionId: 'tool-session',
      publicationId: 'tool-pub',
      generationId: generation.id,
      createdAt: new Date().toISOString()
    },
    agentOptions: { provider: 'not-used', model: 'not-used' },
    resume: false
  });
  const tools = generation.internalContext().get('tools') as ToolRuntime;
  return {
    ledger,
    run,
    tools,
    close: async () => {
      await bridge.dispose();
      await host.close();
    }
  };
}

const definition = (
  execute: ToolDefinition['execute'],
  sideEffect: ToolDefinition['sideEffect'] = 'idempotent'
): ToolDefinition => ({
  name: 'write.document',
  description: 'Write document',
  sideEffect,
  parameters: {
    type: 'object',
    properties: { text: { type: 'string' } },
    additionalProperties: false
  },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
  },
  execute
});

describe('native tools use durable intent and receipt under the held writer', () => {
  it('records stale-plan refusals before effects and accepts a reviewed batch without another model call', async () => {
    const h = await fixture();
    let effects = 0;
    h.tools.register(definition(async () => ({ revision: ++effects }), 'external-unknown'));
    h.tools.register({
      ...definition(async (args) => args),
      name: 'agent.plan',
      sideEffect: 'none',
      parameters: { type: 'object', properties: { steps: { type: 'array' } } }
    });
    const first = [
      { text: 'research', status: 'in_progress' },
      { text: 'write', status: 'pending' }
    ];
    const second = [
      { text: 'research', status: 'completed' },
      { text: 'write', status: 'in_progress' }
    ];
    const ownership = (await h.ledger.resolveRunForSession('tool-session'))!;
    let round = 0;
    const model = async (toolCalls: { id: string; name: string; arguments: string }[]) => {
      const callId = `model-${++round}`;
      const record = {
        runId: ownership.runId,
        callId,
        attemptId: callId,
        kind: 'model' as const,
        providerOrTool: 'test-model',
        writerFence: ownership.writerFence
      };
      await h.ledger.beginDispatch({ ...record, ownership });
      await h.ledger.recordReceipt(record, { outcome: 'succeeded', result: { toolCalls } });
    };
    const plan = (id: string, steps = first) => ({
      id,
      name: 'agent.plan',
      arguments: JSON.stringify({ steps })
    });
    const work = (id: string) => ({ id, name: 'write.document', arguments: '{"text":"draft"}' });
    const execute = (call: ReturnType<typeof work>) =>
      h.tools.execute({
        callId: call.id as never,
        name: call.name,
        arguments: JSON.parse(call.arguments),
        agent: h.run.agent,
        signal: new AbortController().signal
      });
    try {
      await model([plan('plan-1'), work('work-1')]);
      expect((await execute(plan('plan-1'))).isError).toBe(false);
      expect((await execute(work('work-1'))).isError).toBe(false);
      // Reading saved creator/optimizer evidence must be possible before the
      // model reviews the plan. It neither clears the review nor starts work.
      let reads = 0;
      for (const name of [
        'agent_creator_read',
        'skill_creator_read',
        'agent_optimize_read',
        'skill_optimize_read'
      ]) {
        h.tools.register({
          ...definition(async () => ({ state: 'test_failed', read: ++reads })),
          name,
          sideEffect: 'none'
        });
        const read = { id: `read-${name}`, name, arguments: '{}' };
        await model([read]);
        const result = await execute(read);
        expect(result.isError).toBe(false);
        expect(await execute(read)).toEqual(result);
        expect(
          h.ledger.correlationsOf('tool-run').find((call) => call.callId === `tool:${read.id}`)
            ?.receipt?.outcome
        ).toBe('succeeded');
      }
      expect(reads).toBe(4);
      await model([work('work-2')]);
      const refused = await execute(work('work-2'));
      expect(refused).toMatchObject({
        isError: true,
        error: { info: { code: 'plan_progress_required' } }
      });
      expect(await execute(work('work-2'))).toEqual(refused);
      expect(effects).toBe(1);
      expect(
        h.ledger.correlationsOf('tool-run').find((call) => call.callId === 'tool:work-2')?.receipt
          ?.outcome
      ).toBe('failed');
      await model([plan('plan-3', second), work('work-3')]);
      // Independent work is admitted even when it dispatches before the same-batch plan receipt.
      expect((await execute(work('work-3'))).isError).toBe(false);
      expect((await execute(plan('plan-3', second))).isError).toBe(false);
      expect(effects).toBe(2);
      await model([work('work-4')]);
      expect((await execute(work('work-4'))).isError).toBe(true);
      expect(effects).toBe(2);
    } finally {
      await h.close();
    }
  });

  it('ends the turn on a real waiting question and preserves that control in receipt replay', async () => {
    const h = await fixture();
    let questions = 0;
    for (const toolId of ['session.question', 'plugin.question']) {
      h.tools.register(
        defineNativeToolDefinitions({
          specs: [
            {
              id: toolId,
              description: 'Question fixture',
              schema: { type: 'object', properties: {} },
              sideEffect: 'idempotent'
            }
          ],
          runFor: async () => ({ id: 'tool-run' }) as never,
          invoke: async () => {
            questions += 1;
            return { questionId: 'durable-question', awaitingHuman: true };
          }
        })[0]!
      );
    }
    try {
      const input = {
        callId: 'question-call' as never,
        name: 'session.question',
        arguments: {},
        agent: h.run.agent,
        signal: new AbortController().signal
      };
      const first = await h.tools.execute(input);
      expect(first).toMatchObject({ isError: false, concludesTurn: true });
      expect(await h.tools.execute(input)).toEqual(first);
      expect(questions).toBe(1);
      const plugin = await h.tools.execute({
        ...input,
        callId: 'plugin-call' as never,
        name: 'plugin.question'
      });
      expect(plugin.isError).toBe(false);
      expect(plugin.concludesTurn).toBeUndefined();
    } finally {
      await h.close();
    }
  });
  it('records intent before effect, replays without repeating it and refuses changed arguments', async () => {
    const h = await fixture();
    let effects = 0;
    h.tools.register(
      definition(async () => {
        expect(h.ledger.events).toContain('begin:new:tool:tool-call');
        effects += 1;
        return { resourceId: 'server-resource', revision: effects };
      })
    );
    const call = {
      callId: 'tool-call' as never,
      name: 'write.document',
      arguments: { text: 'original' },
      agent: h.run.agent,
      signal: new AbortController().signal
    };
    try {
      const result = await h.tools.execute(call);
      expect(result.isError).toBe(false);
      expect(await h.tools.execute(call)).toEqual(result);
      expect(effects).toBe(1);
      expect((await h.tools.execute({ ...call, arguments: { text: 'changed' } })).isError).toBe(
        true
      );
      expect(effects).toBe(1);
      expect(h.ledger.correlationsOf('tool-run')[0]).toMatchObject({
        kind: 'tool',
        intent: { arguments: { text: 'original' }, sideEffect: 'idempotent' },
        dispatchState: 'completed',
        receipt: { outcome: 'succeeded' }
      });
    } finally {
      await h.close();
    }
  });

  it('does not let receipt capture bypass validation of an around-wrapper value', async () => {
    const h = await fixture();
    let effects = 0;
    h.tools.register(
      definition(async () => {
        effects++;
        return { revision: 1 };
      })
    );
    h.run.agent.ctx.on('tools/execute', async (_exec, next) => {
      await next();
      return { isError: false, value: 'violates the object output contract', content: [] };
    });
    const input = {
      callId: 'invalid-wrapper' as never,
      name: 'write.document',
      arguments: {},
      agent: h.run.agent,
      signal: new AbortController().signal
    };
    try {
      expect(await h.tools.execute(input)).toMatchObject({
        isError: true,
        error: { info: { code: 'INVALID_TOOL_OUTPUT' } }
      });
      expect(await h.tools.execute(input)).toMatchObject({
        isError: true,
        error: { info: { code: 'INVALID_TOOL_OUTPUT' } }
      });
      expect(effects).toBe(1);
    } finally {
      await h.close();
    }
  });

  it.each([false, true])(
    'preserves deferred context in durable replay (failure=%s)',
    async (failed) => {
      const h = await fixture();
      let effects = 0;
      const message = createUserMessage({
        source: { kind: 'tool', callId: 'context-call' as never },
        content: [{ type: 'text', text: 'Complete deferred facts' }]
      });
      h.tools.register(
        definition(async (_args, exec) => {
          effects++;
          exec.deferContext(message);
          if (failed) throw new Error('Known fixture failure');
          return { revision: 1 };
        })
      );
      const input = {
        callId: 'context-call' as never,
        name: 'write.document',
        arguments: {},
        agent: h.run.agent,
        signal: new AbortController().signal
      };
      try {
        const result = await h.tools.execute(input);
        expect(result.isError).toBe(failed);
        expect(result.additionalContexts).toEqual([message]);
        expect(h.ledger.correlationsOf('tool-run')[0]?.receipt).toMatchObject({
          toolResultVersion: 'native-tool-result-v1',
          result: { additionalContexts: [message] }
        });
        expect(await h.tools.execute(input)).toEqual(result);
        expect(effects).toBe(1);
      } finally {
        await h.close();
      }
    }
  );

  it('keeps an uncertain external effect unresolved and never repeats it', async () => {
    const h = await fixture();
    let effects = 0;
    h.tools.register(
      definition(async () => {
        effects += 1;
        throw new Error('connection lost after effect');
      }, 'external-unknown')
    );
    const call = {
      callId: 'unknown-call' as never,
      name: 'write.document',
      arguments: { text: 'original' },
      agent: h.run.agent,
      signal: new AbortController().signal
    };
    try {
      expect((await h.tools.execute(call)).isError).toBe(true);
      expect(h.ledger.correlationsOf('tool-run')[0]).toMatchObject({
        dispatchState: 'external-unknown'
      });
      expect((await h.tools.execute(call)).isError).toBe(true);
      expect(effects).toBe(1);
    } finally {
      await h.close();
    }
  });

  it('never borrows a new writer fence when the old holder completes late', async () => {
    const h = await fixture();
    h.tools.register(
      definition(async () => {
        await h.ledger.releaseWriter({ ...h.run.ownership });
        await h.ledger.claimWriter(h.run.ownership);
        return { written: true };
      })
    );
    try {
      const result = await h.tools.execute({
        callId: 'late-call' as never,
        name: 'write.document',
        arguments: { text: 'original' },
        agent: h.run.agent,
        signal: new AbortController().signal
      });
      expect(result.isError).toBe(true);
      expect(h.ledger.correlationsOf('tool-run')[0]?.receipt).toBeUndefined();
      expect(h.run.holdState?.().lateWrites).toHaveLength(1);
    } finally {
      await h.close();
    }
  });
});

it('persists declared presentation on the admitted dispatch without changing tool identity', async () => {
  const h = await fixture();
  const display = { provider: 'Skill Creator', operation: 'create' };
  h.tools.register(
    defineNativeToolDefinitions({
      specs: [
        {
          id: 'opaque_tool_id',
          display,
          description: 'Save draft',
          schema: { type: 'object', properties: {} },
          sideEffect: 'idempotent'
        }
      ],
      runFor: async () => ({ id: 'tool-run' }) as never,
      invoke: async () => ({ saved: true })
    })[0]!
  );
  try {
    const input = {
      callId: 'display-call' as never,
      name: 'opaque_tool_id',
      arguments: {},
      agent: h.run.agent,
      signal: new AbortController().signal
    };
    const result = await h.tools.execute(input);
    expect(result.isError).toBe(false);
    expect(
      h.ledger.correlationsOf('tool-run').find((call) => call.callId === 'tool:display-call')
    ).toMatchObject({
      providerOrTool: 'opaque_tool_id',
      intent: { display, executionPin: { capability: 'opaque_tool_id' } }
    });
    expect(await h.tools.execute(input)).toEqual(result);
  } finally {
    await h.close();
  }
});
