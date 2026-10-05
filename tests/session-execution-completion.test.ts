import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  ScriptedModelAdapter,
  ProviderHttpError,
  applyModelResponse,
  applyToolReceipts,
  initialDriverState,
  nextDriverAction
} from '@keeco/agent-runtime';

const plan = (status: string) => ({
  content: null,
  toolCalls: [
    {
      id: `plan-${status}`,
      name: 'agent.plan',
      arguments: JSON.stringify({ steps: [{ text: 'Write and verify the file', status }] })
    }
  ]
});

describe('execution completion follows committed plans', () => {
  it('continues after a premature stop and completes only after the plan receipt', async () => {
    const store = new InMemoryRunStore();
    const model = new ScriptedModelAdapter([
      plan('in_progress'),
      { content: 'Now I will write the file:', toolCalls: [] },
      plan('completed'),
      { content: 'The file has been verified.', toolCalls: [] }
    ]);
    const service = new AgentRunService({
      store,
      scope: { tenantId: 'local', workspaceId: 'default' },
      authority: 'test',
      targets: [
        new LocalTrustedTarget(model, [
          {
            id: 'agent.plan',
            version: '1.0.0',
            sideEffect: 'none',
            async run(input) {
              return { steps: input['steps'] };
            }
          }
        ])
      ]
    });
    const submitted = await service.submit({
      idempotencyKey: 'completion-regression',
      prompt: 'Write the file',
      tools: ['agent.plan']
    });
    if (submitted.outcome !== 'created') throw new Error('submit failed');
    await service.dispatchAll();
    expect(await store.getRun(submitted.run.id)).toMatchObject({
      status: 'succeeded',
      output: 'The file has been verified.'
    });
    expect(
      (await store.listCalls(submitted.run.id)).filter((call) => call.kind === 'model')
    ).toHaveLength(4);
    const resumed = (await store.listCalls(submitted.run.id)).filter(
      (call) => call.kind === 'model'
    )[2]!;
    expect(
      (resumed.input['transcript'] as { content: string }[]).filter((entry) =>
        entry.content.startsWith('Execution checkpoint:')
      )
    ).toHaveLength(1);
  });

  it('continues unfinished plans without an implicit retry budget across checkpoints', () => {
    let state = applyModelResponse(initialDriverState('write'), plan('pending'));
    state = applyToolReceipts(state, [
      {
        toolCallId: 'plan-pending',
        succeeded: true,
        output: JSON.stringify({ steps: [{ text: 'write', status: 'pending' }] })
      }
    ]);
    for (let index = 0; index < 30; index++) {
      state = applyModelResponse(JSON.parse(JSON.stringify(state)), {
        content: 'I will continue.',
        toolCalls: []
      });
    }
    expect(nextDriverAction(state)).toMatchObject({ action: 'create-model-call' });
    expect(state.finalOutput).toBeNull();
  });

  it('does not trust failed plan updates or completion claims in prose', () => {
    let state = applyModelResponse(initialDriverState('write'), plan('pending'));
    state = applyToolReceipts(state, [
      {
        toolCallId: 'plan-pending',
        succeeded: true,
        output: '{"steps":[{"text":"write","status":"pending"}]}'
      }
    ]);
    state = applyModelResponse(state, plan('completed'));
    state = applyToolReceipts(state, [
      {
        toolCallId: 'plan-completed',
        succeeded: false,
        output: '{"steps":[{"text":"write","status":"completed"}]}'
      }
    ]);
    state = applyModelResponse(state, { content: 'Everything is complete.', toolCalls: [] });
    expect(nextDriverAction(state).action).toBe('create-model-call');
  });

  it('allows ordinary answers without a recorded plan', () => {
    expect(
      nextDriverAction(
        applyModelResponse(initialDriverState('hello'), { content: 'Hello', toolCalls: [] })
      )
    ).toEqual({ action: 'complete', output: 'Hello' });
  });
});

describe('durable completion and transient recovery', () => {
  const finish = (status = 'completed') => ({
    content: null,
    toolCalls: [
      {
        id: 'finish',
        name: 'agent.finish',
        arguments: JSON.stringify({ status, summary: 'Verified answer' })
      }
    ]
  });
  it('does not end a planless request on prose, but accepts a committed explicit finish', () => {
    let state: ReturnType<typeof initialDriverState> = {
      ...initialDriverState('write'),
      requireCompletion: true
    };
    state = applyModelResponse(state, { content: 'I will now write the file.', toolCalls: [] });
    expect(nextDriverAction(state).action).toBe('create-model-call');
    state = applyModelResponse(state, finish());
    state = applyToolReceipts(state, [
      {
        toolCallId: 'finish',
        succeeded: true,
        output: '{"status":"completed","summary":"Verified answer"}'
      }
    ]);
    expect(nextDriverAction(state)).toEqual({ action: 'complete', output: 'Verified answer' });
  });
  it('rejects a finish in a parallel round, unfinished plan, or failed receipt; permits explicit blockers', () => {
    const start = {
      ...initialDriverState('write'),
      requireCompletion: true,
      plan: [{ text: 'write', status: 'pending' as const }]
    };
    for (const succeeded of [true, false]) {
      const next = applyToolReceipts(applyModelResponse(start, finish()), [
        { toolCallId: 'finish', succeeded, output: '{"status":"completed","summary":"Done"}' }
      ]);
      expect(nextDriverAction(next).action).toBe('create-model-call');
    }
    const blocked = applyToolReceipts(applyModelResponse(start, finish('blocked')), [
      {
        toolCallId: 'finish',
        succeeded: true,
        output: '{"status":"blocked","summary":"Missing permission to update the file"}'
      }
    ]);
    expect(nextDriverAction(blocked)).toMatchObject({ action: 'fail', code: 'task_blocked' });
    const parallel = applyModelResponse(
      { ...start, plan: [] },
      {
        content: null,
        toolCalls: [...finish().toolCalls, { id: 'write', name: 'write', arguments: '{}' }]
      }
    );
    expect(
      nextDriverAction(
        applyToolReceipts(parallel, [
          {
            toolCallId: 'finish',
            succeeded: true,
            output: '{"status":"completed","summary":"Done"}'
          },
          { toolCallId: 'write', succeeded: true, output: 'ok' }
        ])
      ).action
    ).toBe('create-model-call');
  });
  it.each(['provider_timeout', 'provider_unreachable', 'provider_http_error'] as const)(
    'retries %s after restart without rerunning an earlier tool',
    async (code) => {
      const store = new InMemoryRunStore();
      let now = Date.now(),
        turns = 0,
        writes = 0;
      const target = new LocalTrustedTarget(
        {
          id: 'retry-model',
          async generate() {
            turns++;
            if (turns === 1)
              return {
                content: null,
                toolCalls: [{ id: 'write', name: 'write', arguments: '{}' }]
              };
            if (turns === 2) throw new ProviderHttpError(code, 503, 'model provider HTTP 503');
            return { content: 'Verified', toolCalls: [] };
          }
        },
        [
          {
            id: 'write',
            version: '1',
            sideEffect: 'external-unknown',
            async run() {
              writes++;
              return { ok: true };
            }
          }
        ]
      );
      const options = {
        store,
        targets: [target],
        scope: { tenantId: 'local', workspaceId: 'default' },
        authority: 'test',
        now: () => new Date(now)
      };
      const service = new AgentRunService(options);
      const submitted = await service.submit({
        idempotencyKey: code,
        prompt: 'write',
        tools: ['write']
      });
      if (submitted.outcome !== 'created') throw new Error('submit');
      await service.dispatchAll();
      expect((await store.getRun(submitted.run.id))?.status).toBe('running');
      expect(turns).toBe(2);
      const restarted = new AgentRunService(options);
      await restarted.recover();
      await restarted.dispatchAll();
      expect(turns).toBe(2);
      now += 1001;
      await restarted.recover();
      await restarted.dispatchAll();
      expect(await store.getRun(submitted.run.id)).toMatchObject({
        status: 'succeeded',
        output: 'Verified'
      });
      expect(writes).toBe(1);
      expect(
        (await store.listCalls(submitted.run.id)).filter((c) => c.status === 'failed')
      ).toHaveLength(1);
    }
  );
  it.each([400, 401, 403])('does not retry permanent HTTP %s', async (status) => {
    const store = new InMemoryRunStore();
    const service = new AgentRunService({
      store,
      authority: 'test',
      scope: { tenantId: 'local', workspaceId: 'default' },
      targets: [
        new LocalTrustedTarget(
          {
            id: 'bad',
            async generate() {
              throw new ProviderHttpError(
                'provider_http_error',
                status,
                `model provider HTTP ${status}`
              );
            }
          },
          []
        )
      ]
    });
    const submitted = await service.submit({ idempotencyKey: String(status), prompt: 'hello' });
    if (submitted.outcome !== 'created') throw new Error('submit');
    await service.dispatchAll();
    expect((await store.getRun(submitted.run.id))?.status).toBe('failed');
    expect(await store.listCalls(submitted.run.id)).toHaveLength(1);
  });
});
