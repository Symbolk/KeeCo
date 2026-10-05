import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentRunService,
  InMemoryRunStore,
  PgRunStore,
  LocalTrustedTarget,
  EchoModelAdapter,
  type RunStore,
  type ExecutionPrincipal,
  type ToolCapability,
  prepareToolInput,
  type ModelClient
} from '@keeco/agent-runtime';
import {
  GraphDriver,
  compileGraphPlan,
  graphObject,
  parseGraphValue,
  encodeGraphValue,
  nextAgentStepDecision,
  adoptedGraphSteerInputIds,
  type GraphDriverState,
  type GraphExecutionPort,
  type GraphPlan
} from '@keeco/agent-runtime/graph';
import { parseAgentSpec, isGraphAgentSpec } from '@keeco/agent-platform';
import {
  baseNode,
  branching,
  compile,
  definition,
  edge,
  end,
  fixtures,
  literal,
  looping,
  ref,
  start,
  transform
} from './helpers/graph-driver-fixtures.js';

const now = new Date('2026-09-23T00:00:00Z');
const principal: ExecutionPrincipal = {
  tenantId: 'personal',
  workspaceId: 'personal',
  subject: { kind: 'user', id: 'person' },
  source: 'http-session',
  delegatedBy: null
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const modelPlan = () => {
  const source = definition(
    [
      start(),
      {
        ...baseNode('model'),
        kind: 'ModelCall',
        config: { modelCall: { modelDependencyId: 'model' } },
        inputs: [{ name: 'input', schemaRef: '#/schemas/text', expression: ref('start.value') }],
        outputs: [{ name: 'value', schemaRef: '#/schemas/text' }]
      },
      end(ref('model.value'))
    ],
    [edge('start', 'model'), edge('model', 'end')]
  );
  source.dependencyRequirements = [
    { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
  ];
  return compile(source);
};

for (const backend of ['memory', 'pg'] as const) {
  const suite =
    backend === 'pg' && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`${backend} graph execution through the existing Run service`, () => {
    let store: RunStore, fresh: RunStore;
    let currentTime: Date;
    const cleanup: (() => Promise<unknown>)[] = [];
    beforeEach(async () => {
      currentTime = new Date(now);
      if (backend === 'memory') {
        store = fresh = new InMemoryRunStore();
        return;
      }
      const config = await loadConfig('.local/test-database.yaml');
      if (!config.database) throw new Error('Database required');
      const schema = `graph_run_${randomBytes(8).toString('hex')}`,
        database = { ...config.database, schema };
      const pool = createPool(database, () => {});
      cleanup.push(async () => {
        try {
          await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
        } finally {
          await pool.end();
        }
      });
      await migrate(pool, resolve('migrations'), schema);
      const other = createPool(database, () => {});
      cleanup.push(() => other.end());
      store = new PgRunStore(pool);
      fresh = new PgRunStore(other);
    });
    afterEach(async () => {
      for (const close of cleanup.splice(0).reverse()) await close();
    });

    /** Adapter is explicitly a fixture: no credential, release approval or provider claim. */
    function adapter(plan: GraphPlan): GraphExecutionPort {
      return {
        async load(run) {
          return {
            plan: JSON.parse(JSON.stringify(plan)),
            input: parseGraphValue(run.input.prompt)
          };
        },
        async prepare(request) {
          const decoded = JSON.parse(encodeGraphValue(request.input));
          const text =
            typeof decoded === 'string' ? decoded : (decoded.messages?.[0]?.content ?? 'fixture');
          return {
            kind: 'model',
            capabilityId: 'model.generate',
            capabilityVersion: '1.0.0',
            sideEffect: 'none',
            deadlineAt: null,
            input: { transcript: [{ role: 'user', content: text }], tools: [], round: 0 }
          };
        },
        decode(request, call) {
          const text = String(call.result?.content);
          const value =
            request.node.kind === 'AgentStep'
              ? parseGraphValue(JSON.stringify({ text, tool_calls: [] }))
              : parseGraphValue(JSON.stringify(text));
          return {
            port: 'success',
            outputs: graphObject([[request.node.outputs[0]!.name, value]])
          };
        }
      };
    }
    function service(
      port: GraphExecutionPort,
      targetStore = store,
      model: ModelClient = new EchoModelAdapter(),
      tools: ToolCapability[] = []
    ) {
      return new AgentRunService({
        store: targetStore,
        scope: principal,
        authority: 'fixture',
        workerId: randomBytes(5).toString('hex'),
        now: () => currentTime,
        graph: port,
        targets: [new LocalTrustedTarget(model, tools)],
        maxConcurrentAttempts: 2
      });
    }

    function multiCallFixture() {
      const parsed = parseAgentSpec(fixtures.runnableAgent);
      if (!isGraphAgentSpec(parsed)) throw new Error('Graph required');
      const plan = compileGraphPlan(parsed);
      let effects = 0;
      const tool: ToolCapability = {
        id: 'fixture.lookup',
        version: '1.0.0',
        sideEffect: 'external-unknown',
        async run(input) {
          effects++;
          return { value: input.value };
        }
      };
      const model: ModelClient = {
        id: 'fixture-agent-step',
        async generate(request) {
          const receipt = request.transcript.find((entry) => entry.role === 'tool');
          return receipt
            ? { content: `fixture final: ${receipt.content}`, toolCalls: [] }
            : {
                content: 'fixture preparation',
                toolCalls: [
                  { id: 'actual-model-tool-id', name: tool.id, arguments: '{"value":42}' }
                ]
              };
        }
      };
      const base = adapter(plan);
      const port: GraphExecutionPort = {
        ...base,
        async advance(request, run, calls) {
          const next = nextAgentStepDecision(
            [{ role: 'user', content: 'fixture request' }],
            calls,
            ((run.driverState as GraphDriverState).steers ?? []).filter(
              (entry) => entry.requestKey === request.key
            )
          );
          if (next.kind === 'complete')
            return {
              kind: 'ready',
              outcome: 'succeeded',
              port: 'success',
              outputs: graphObject([
                [
                  request.node.outputs[0]!.name,
                  parseGraphValue(JSON.stringify({ text: next.output, tool_calls: [] }))
                ]
              ])
            };
          if (next.kind === 'failed' || next.kind === 'unknown')
            return { kind: 'ready', outcome: next.kind, code: next.code, message: next.message };
          if (next.kind === 'waiting') return next;
          if (next.kind === 'model')
            return {
              kind: 'call',
              sequence: next.sequence,
              call: {
                ...(await base.prepare(request, run)),
                input: {
                  transcript: next.transcript,
                  tools: [{ id: tool.id }],
                  round: next.round,
                  ...(next.steerInputs?.length ? { steerInputs: next.steerInputs } : {})
                }
              }
            };
          return {
            kind: 'call',
            sequence: next.sequence,
            call: {
              kind: 'tool',
              capabilityId: next.tool.name,
              capabilityVersion: tool.version,
              sideEffect: tool.sideEffect,
              deadlineAt: null,
              input: prepareToolInput(next.tool, next.round).input
            }
          };
        }
      };
      return { port, model, tools: [tool], effects: () => effects };
    }

    it('resumes a multi-call node across workers without repeating its completed tool', async () => {
      const f = multiCallFixture();
      const api = service(f.port, store, f.model, f.tools);
      const run = await submit(api, '{"question":"fixture"}', 10, 1, ['fixture.lookup']);
      expect(await api.dispatchAll(1)).toBe(1);
      expect((await fresh.getRun(run.id))?.status).toBe('running');
      const restarted = service(f.port, fresh, f.model, f.tools);
      await Promise.all([restarted.recover(), api.recover()]);
      expect(await restarted.dispatchAll(1)).toBe(1);
      expect(f.effects()).toBe(1);
      expect((await fresh.getRun(run.id))?.status).toBe('running');
      await Promise.all([restarted.recover(), api.recover()]);
      expect(await restarted.dispatchAll()).toBe(1);
      expect((await fresh.getRun(run.id))?.output).toContain('fixture final:');
      const calls = await fresh.listCalls(run.id);
      expect(calls.map((call) => call.kind)).toEqual(['model', 'tool', 'model']);
      expect(
        calls.map((call) => (call.input.graphRequest as { sequence: number }).sequence)
      ).toEqual([0, 1, 2]);
      expect(calls.every((call) => call.attemptCount === 1)).toBe(true);
      expect(calls[2]?.input.transcript).toEqual([
        { role: 'user', content: 'fixture request' },
        {
          role: 'assistant',
          content: 'fixture preparation',
          toolName: 'fixture.lookup',
          toolCalls: [
            { id: 'actual-model-tool-id', name: 'fixture.lookup', arguments: '{"value":42}' }
          ]
        },
        {
          role: 'tool',
          content: '{"value":42}',
          toolCallId: 'actual-model-tool-id',
          toolName: 'fixture.lookup'
        }
      ]);
      const mismatched = structuredClone(calls);
      mismatched[1]!.input.toolCallId = 'another-call';
      expect(
        nextAgentStepDecision([{ role: 'user', content: 'fixture request' }], mismatched)
      ).toMatchObject({ kind: 'failed', code: 'graph_receipt_invalid' });
      expect(f.effects()).toBe(1);
      const transitions = (await fresh.listEvents(run.id, 0, 100)).events.flatMap((event) =>
        Array.isArray(event.payload.nodeTransitions) ? event.payload.nodeTransitions : []
      );
      expect(
        transitions.filter((item) => item.nodeId === 'agent-step').map((item) => item.status)
      ).toEqual(['running', 'succeeded']);
    });

    it('adopts an in-flight supplement once after recovery without repeating completed tools', async () => {
      const f = multiCallFixture();
      const entered = deferred<void>();
      const release = deferred<void>();
      const original = f.model.generate.bind(f.model);
      const supplement = { inputId: 'steer-one', text: 'Include the verified filename.' };
      const model: ModelClient = {
        id: 'steer-fixture',
        async generate(request) {
          if (
            request.transcript.some(
              (entry) => entry.role === 'user' && entry.content === supplement.text
            )
          )
            return { content: 'Fixture final with verified filename.', toolCalls: [] };
          if (request.transcript.some((entry) => entry.role === 'tool')) {
            entered.resolve();
            await release.promise;
          }
          return original(request);
        }
      };
      const api = service(f.port, store, model, f.tools);
      const run = await submit(api, '{"question":"fixture"}', 10, 1, ['fixture.lookup']);
      expect(await api.supportsGraphSteerInput(run.id)).toBe(true);
      await api.dispatchAll(1);
      await api.dispatchAll(1);
      const sampling = api.dispatchAll(1);
      await entered.promise;
      const restarted = service(f.port, fresh, model, f.tools);
      try {
        const receipts = await Promise.all([
          api.steerInput(run.id, supplement),
          restarted.steerInput(run.id, supplement)
        ]);
        expect(receipts.every((receipt) => receipt.outcome === 'appended')).toBe(true);
        const current = (await fresh.getRun(run.id))!;
        expect((current.driverState as GraphDriverState).steers).toHaveLength(1);
        const calls = await fresh.listCalls(run.id);
        expect(calls).toHaveLength(3);
        expect(calls[2]!.input.transcript).not.toContainEqual({
          role: 'user',
          content: supplement.text
        });
        expect(adoptedGraphSteerInputIds(current, calls)).toEqual([]);
      } finally {
        release.resolve();
      }
      await sampling;
      expect((await fresh.getRun(run.id))!.status).toBe('running');
      await Promise.all([api.recover(), restarted.recover()]);
      expect(await restarted.dispatchAll()).toBe(1);
      const completed = (await fresh.getRun(run.id))!;
      const calls = await fresh.listCalls(run.id);
      expect(completed.status).toBe('succeeded');
      expect(completed.output).toContain('Fixture final with verified filename.');
      expect(calls.map((call) => call.kind)).toEqual(['model', 'tool', 'model', 'model']);
      expect(calls[3]!.input.steerInputs).toEqual([supplement]);
      expect((calls[3]!.input.transcript as unknown[]).slice(-2)).toEqual([
        { role: 'assistant', content: 'fixture final: {"value":42}' },
        { role: 'user', content: supplement.text }
      ]);
      expect(adoptedGraphSteerInputIds(completed, calls)).toEqual([supplement.inputId]);
      const failedCalls = structuredClone(calls);
      failedCalls[3]!.status = 'failed';
      expect(adoptedGraphSteerInputIds(completed, failedCalls)).toEqual([]);
      const wrongGeneration = structuredClone(calls);
      wrongGeneration[3]!.generation++;
      expect(adoptedGraphSteerInputIds(completed, wrongGeneration)).toEqual([]);
      const wrongRequest = structuredClone(calls);
      (wrongRequest[3]!.input.graphRequest as { key: string }).key = 'other-agent';
      expect(adoptedGraphSteerInputIds(completed, wrongRequest)).toEqual([]);
      expect(await restarted.steerInput(run.id, supplement)).toMatchObject({ outcome: 'appended' });
      expect(await restarted.steerInput(run.id, { ...supplement, text: '' })).toMatchObject({
        outcome: 'steer_conflict'
      });
      expect(
        await restarted.steerInput(run.id, { ...supplement, text: 'different' })
      ).toMatchObject({ outcome: 'steer_conflict' });
      expect(await restarted.dispatchAll()).toBe(0);
      expect(f.effects()).toBe(1);
      expect(
        (await fresh.listEvents(run.id, 0, 100)).events.filter(
          (event) => event.type === 'input.steered'
        )
      ).toHaveLength(1);
    });

    it.each([false, true])(
      'refuses supplements to a fixed workflow, including after recovery (parallel: %s)',
      async (parallel) => {
        const source = branching(true);
        source.dependencyRequirements = [
          { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
        ];
        source.graph.nodes = source.graph.nodes.map((node) =>
          node.id === 'left' || node.id === 'right'
            ? {
                ...baseNode(node.id),
                kind: 'ModelCall' as const,
                config: { modelCall: { modelDependencyId: 'model' } },
                inputs: [
                  { name: 'input', schemaRef: '#/schemas/text', expression: literal(node.id) }
                ],
                outputs: [{ name: 'value', schemaRef: '#/schemas/text' }]
              }
            : node
        );
        const plan = parallel ? compile(source) : modelPlan();
        const api = service(adapter(plan));
        const run = await submit(api);
        const supplement = { inputId: 'fixed-workflow-supplement', text: 'include sources' };
        expect(await api.supportsGraphSteerInput(run.id)).toBe(false);
        expect(await api.steerInput(run.id, supplement)).toEqual({
          outcome: 'steer_not_supported'
        });
        await api.dispatchAll(1);
        const restarted = service(adapter(plan), fresh);
        await restarted.recover();
        expect(await restarted.steerInput(run.id, supplement)).toEqual({
          outcome: 'steer_not_supported'
        });
        await restarted.dispatchAll();
        expect((await fresh.getRun(run.id))!.status).toBe('succeeded');
        expect((await fresh.getRun(run.id))!.driverState).not.toHaveProperty('steers');
        const calls = await fresh.listCalls(run.id);
        expect(calls).toHaveLength(parallel ? 2 : 1);
        expect(
          calls.every(
            (call) =>
              !(call.input.transcript as { content: string }[]).some(
                (message) => message.content === supplement.text
              )
          )
        ).toBe(true);
        expect(adoptedGraphSteerInputIds((await fresh.getRun(run.id))!, calls)).toEqual([]);
      }
    );

    it('applies the existing call budget to every call inside a multi-call node', async () => {
      const f = multiCallFixture();
      const api = service(f.port, store, f.model, f.tools);
      const run = await submit(api, '{"question":"fixture"}', 2, 1, ['fixture.lookup']);
      await api.dispatchAll();
      expect((await fresh.getRun(run.id))?.failure?.code).toBe('budget_exhausted');
      expect(await fresh.listCalls(run.id)).toHaveLength(2);
      expect(f.effects()).toBe(1);
      await service(f.port, fresh, f.model, f.tools).recover();
      expect(await api.dispatchAll()).toBe(0);
    });

    it('does not continue the model or repeat an unknown multi-call tool effect', async () => {
      const f = multiCallFixture();
      const api = service(f.port, store, f.model, f.tools);
      const run = await submit(api, '{"question":"fixture"}', 10, 1, ['fixture.lookup']);
      await api.dispatchAll(1);
      const claim = await fresh.claimDispatch({ workerId: 'lost-tool', leaseTtlMs: 1000, now });
      if (!claim) throw new Error('Expected pending tool');
      await fresh.applyReceipt({
        attemptId: claim.attempt.id,
        now,
        receipt: {
          attemptId: claim.attempt.id,
          leaseGeneration: claim.attempt.generation,
          outcome: 'external-unknown',
          error: { code: 'fixture_lost_receipt', message: 'Fixture completion unknown' }
        }
      });
      await service(f.port, fresh, f.model, f.tools).recover();
      expect((await fresh.getRun(run.id))?.failure?.code).toBe('unknown_side_effect');
      expect((await fresh.getRun(run.id))?.output).toBeNull();
      expect(await api.dispatchAll()).toBe(0);
      expect(await fresh.listCalls(run.id)).toHaveLength(2);
    });

    it('feeds an actual failed tool receipt back to the model without claiming tool success', async () => {
      const f = multiCallFixture();
      const tools = [
        {
          ...f.tools[0]!,
          async run(): Promise<Record<string, unknown>> {
            throw new Error('fixture tool refused');
          }
        }
      ];
      const api = service(f.port, store, f.model, tools);
      const run = await submit(api, '{"question":"fixture"}', 10, 1, ['fixture.lookup']);
      await api.dispatchAll();
      const calls = await fresh.listCalls(run.id);
      expect(calls.map((call) => call.status)).toEqual(['succeeded', 'failed', 'succeeded']);
      expect((await fresh.getRun(run.id))?.output).toContain('fixture tool refused');
      expect((await fresh.getRun(run.id))?.status).toBe('succeeded');
    });
    async function submit(
      api: AgentRunService,
      prompt = '"hello"',
      maxCalls = 10,
      maxAttempts = 1,
      tools: string[] = []
    ) {
      const result = await api.submit(
        {
          idempotencyKey: randomBytes(8).toString('hex'),
          prompt,
          tools,
          budget: { maxCalls, maxAttemptsPerCall: maxAttempts, runDeadlineMs: 60_000 }
        },
        { principal }
      );
      if (result.outcome !== 'created') throw new Error('Expected new run');
      return result.run;
    }

    it('runs the unchanged runnable Agent graph through actual ledger dispatch and output projection', async () => {
      const parsed = parseAgentSpec(fixtures.runnableAgent);
      if (!isGraphAgentSpec(parsed)) throw new Error('Graph required');
      const plan = compileGraphPlan(parsed),
        api = service(adapter(plan));
      const run = await submit(api, '{"question":"个人的报告"}');
      expect((await fresh.getRun(run.id))?.status).toBe('running');
      expect(await api.dispatchAll()).toBe(1);
      const finished = await fresh.getRun(run.id);
      expect(finished?.status).toBe('succeeded');
      expect(finished?.output).toContain('echo: 个人的报告');
      expect(finished?.input.principal).toEqual(principal);
      expect((await fresh.listCalls(run.id))[0]?.input.graphRequest).toMatchObject({
        nodeId: 'agent-step',
        planDigest: plan.digest
      });
    });

    it('adopts a committed receipt through a new worker without redispatching the model', async () => {
      const plan = modelPlan(),
        run = await submit(service(adapter(plan)));
      const claim = await fresh.claimDispatch({ workerId: 'crashed', leaseTtlMs: 1000, now });
      if (!claim) throw new Error('Missing model');
      await fresh.applyReceipt({
        attemptId: claim.attempt.id,
        receipt: {
          attemptId: claim.attempt.id,
          leaseGeneration: 1,
          outcome: 'succeeded',
          output: { content: 'persisted answer', toolCalls: [] }
        },
        now
      });
      const restarted = service(adapter(plan), fresh);
      expect(await restarted.supportsGraphSteerInput(run.id)).toBe(false);
      await Promise.all([restarted.recover(), service(adapter(plan), store).recover()]);
      expect((await fresh.getRun(run.id))?.output).toBe('"persisted answer"');
      expect(await restarted.dispatchAll()).toBe(0);
      expect((await fresh.listCalls(run.id))[0]?.attemptCount).toBe(1);
      const events = (await fresh.listEvents(run.id, 0, 100)).events;
      const transitions = events.flatMap((event) =>
        Array.isArray(event.payload.nodeTransitions) ? event.payload.nodeTransitions : []
      );
      expect(transitions.map((row) => [row.nodeId, row.status])).toEqual([
        ['start', 'running'],
        ['start', 'succeeded'],
        ['model', 'running'],
        ['model', 'succeeded'],
        ['end', 'running'],
        ['end', 'succeeded']
      ]);
      expect(events.at(-1)).toMatchObject({
        type: 'run.succeeded',
        payload: {
          planDigest: plan.digest,
          generation: 1,
          nodeTransitions: [
            { nodeId: 'end', status: 'running' },
            { nodeId: 'end', status: 'succeeded' }
          ]
        }
      });
      await restarted.recover();
      expect((await fresh.listEvents(run.id, 0, 100)).events).toEqual(events);
    });

    it('commits a Checkpoint node with its next position and resumes at it after rewind', async () => {
      const spec = definition(
        [
          start(),
          {
            ...baseNode('checkpoint'),
            kind: 'Checkpoint',
            config: { checkpoint: { name: 'before-model' } }
          },
          {
            ...baseNode('model'),
            kind: 'ModelCall',
            config: { modelCall: { modelDependencyId: 'model' } },
            inputs: [
              { name: 'input', schemaRef: '#/schemas/text', expression: ref('start.value') }
            ],
            outputs: [{ name: 'value', schemaRef: '#/schemas/text' }]
          },
          end(ref('model.value'))
        ],
        [edge('start', 'checkpoint'), edge('checkpoint', 'model'), edge('model', 'end')]
      );
      spec.dependencyRequirements = [
        { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
      ];
      const plan = compile(spec),
        api = service(adapter(plan)),
        run = await submit(api);
      const checkpoint = (await fresh.listCheckpoints(run.id)).find(
        (cp) => cp.reason === 'before-model'
      )!;
      expect(checkpoint).toBeDefined();
      expect(await service(adapter(plan), fresh).rewind(run.id, checkpoint.id)).toMatchObject({
        outcome: 'rewound'
      });
      const calls = await fresh.listCalls(run.id);
      expect(calls.map((c) => c.generation).sort()).toEqual([1, 2]);
      expect(calls.find((c) => c.generation === 1)?.status).toBe('canceled');
      await service(adapter(plan), fresh).dispatchAll();
      expect((await fresh.getRun(run.id))?.status).toBe('succeeded');
    });

    it('fences asynchronous node preparation if another worker rewinds first', async () => {
      const plan = modelPlan(),
        base = adapter(plan),
        entered = deferred<string>(),
        release = deferred<void>();
      let first = true;
      const api = service({
        ...base,
        async prepare(request, run) {
          if (first) {
            first = false;
            entered.resolve(run.id);
            await release.promise;
          }
          return base.prepare(request, run);
        }
      });
      const submitting = submit(api);
      const id = await entered.promise;
      try {
        const [initial] = await fresh.listCheckpoints(id);
        expect(await service(adapter(plan), fresh).rewind(id, initial!.id)).toMatchObject({
          outcome: 'rewound'
        });
      } finally {
        release.resolve();
      }
      await submitting;
      const calls = await fresh.listCalls(id);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.generation).toBe(2);
      await api.dispatchAll();
      expect((await fresh.getRun(id))?.status).toBe('succeeded');
    });

    it('isolates repeated loop model nodes by iteration even after worker replacement', async () => {
      const source = looping();
      source.graph.nodes = source.graph.nodes.map((node) =>
        node.id === 'body'
          ? {
              ...node,
              kind: 'ModelCall',
              config: { modelCall: { modelDependencyId: 'model' } },
              inputs: [{ name: 'input', schemaRef: '#/schemas/text', expression: ref('item') }]
            }
          : node
      );
      source.dependencyRequirements = [
        { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
      ];
      const plan = compile(source),
        api = service(adapter(plan)),
        run = await submit(api, '["first","second"]');
      await api.dispatchAll(1);
      await service(adapter(plan), fresh).recover();
      await service(adapter(plan), fresh).dispatchAll();
      expect((await fresh.getRun(run.id))?.output).toBe('["echo: first","echo: second"]');
      const calls = await fresh.listCalls(run.id);
      expect(calls).toHaveLength(2);
      expect(new Set(calls.map((c) => c.idempotencyKey)).size).toBe(2);
      expect(calls.every((c) => c.attemptCount === 1)).toBe(true);
    });

    it('lets existing cancellation stop graph calls without completing the graph', async () => {
      const plan = modelPlan(),
        api = service(adapter(plan)),
        run = await submit(api);
      expect(await api.cancel(run.id)).toMatchObject({ outcome: 'canceled' });
      await service(adapter(plan), fresh).recover();
      expect(await api.dispatchAll()).toBe(0);
      expect((await fresh.getRun(run.id))?.status).toBe('canceled');
      expect((await fresh.getRun(run.id))?.output).toBeNull();
    });

    it('dispatches parallel branches concurrently and joins their declared outputs', async () => {
      const source = branching(true);
      source.graph.nodes = source.graph.nodes.map((node) =>
        ['left', 'right'].includes(node.id)
          ? {
              ...node,
              kind: 'ModelCall',
              config: { modelCall: { modelDependencyId: 'model' } },
              inputs: [{ name: 'input', schemaRef: '#/schemas/text', expression: literal(node.id) }]
            }
          : node
      );
      source.dependencyRequirements = [
        { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
      ];
      const plan = compile(source),
        entered = deferred<void>(),
        release = deferred<void>();
      const started: string[] = [];
      const echo = new EchoModelAdapter();
      const api = service(adapter(plan), store, {
        id: 'parallel-graph-fixture',
        async generate(request) {
          started.push(request.transcript[0]!.content!);
          if (started.length === 2) entered.resolve();
          await release.promise;
          return echo.generate(request);
        }
      });
      const run = await submit(api);
      const dispatch = api.dispatchAll();
      try {
        await entered.promise;
        expect(started.sort()).toEqual(['left', 'right']);
        expect((await fresh.getRun(run.id))?.status).toBe('running');
      } finally {
        release.resolve();
      }
      await dispatch;
      expect((await fresh.getRun(run.id))?.output).toBe('"echo: left"');
      expect((await fresh.listCalls(run.id)).every((call) => call.attemptCount === 1)).toBe(true);
    });

    it('rekeys a checkpoint waiting for a model when another worker rewinds it', async () => {
      const plan = modelPlan(),
        run = await submit(service(adapter(plan)));
      const before = (await fresh.getRun(run.id))!;
      const driver = new GraphDriver(plan);
      const original = driver.pendingRequests(before.driverState)[0]!;
      await fresh.saveCheckpoint({
        id: 'waiting',
        runId: run.id,
        generation: before.leaseGeneration,
        state: before.driverState,
        reason: 'waiting-model',
        now
      });
      const restarted = service(adapter(plan), fresh);
      expect(await restarted.rewind(run.id, 'waiting')).toMatchObject({ outcome: 'rewound' });
      const after = (await fresh.getRun(run.id))!;
      const resumed = driver.pendingRequests(after.driverState)[0]!;
      expect(resumed.key).not.toBe(original.key);
      expect(resumed.path).toEqual(original.path);
      expect(resumed.generation).toBe(2);
      await restarted.dispatchAll();
      expect((await fresh.getRun(run.id))?.output).toBe('"echo: hello"');
      expect((await fresh.listCalls(run.id)).map((call) => call.status).sort()).toEqual([
        'canceled',
        'succeeded'
      ]);
    });

    it('retries a safe failed node within both node and run attempt limits', async () => {
      const source = structuredClone(modelPlan().definition);
      source.graph.nodes.find((node) => node.id === 'model')!.failurePolicy = { maxAttempts: 2 };
      const plan = compileGraphPlan(source),
        echo = new EchoModelAdapter();
      let attempts = 0;
      const api = service(adapter(plan), store, {
        id: 'retry-graph-fixture',
        async generate(request) {
          if (++attempts === 1) throw new Error('transient model failure');
          return echo.generate(request);
        }
      });
      const run = await submit(api, '"hello"', 10, 2);
      await api.dispatchAll();
      expect(attempts).toBe(2);
      expect((await fresh.getRun(run.id))?.output).toBe('"echo: hello"');
      const calls = await fresh.listCalls(run.id);
      expect(calls).toHaveLength(2);
      expect(calls.map((call) => call.status).sort()).toEqual(['failed', 'succeeded']);
      expect((await fresh.getRun(run.id))?.driverState).toMatchObject({
        failures: [expect.objectContaining({ nodeId: 'model' })]
      });
    });

    it('does not redispatch a lost lease beyond the graph node attempt limit', async () => {
      const plan = modelPlan(),
        api = service(adapter(plan));
      const run = await submit(api, '"hello"', 10, 3);
      const claim = await fresh.claimDispatch({ workerId: 'lost', leaseTtlMs: 1000, now });
      expect(claim).not.toBeNull();
      currentTime = new Date(now.getTime() + 1500);
      await service(adapter(plan), fresh).recover();
      expect(await api.dispatchAll()).toBe(0);
      expect((await fresh.getRun(run.id))?.status).toBe('failed');
      expect((await fresh.listCalls(run.id))[0]?.attemptCount).toBe(1);
    });

    it('carries the remaining run attempt allowance across node retry and lease recovery', async () => {
      const source = structuredClone(modelPlan().definition);
      source.graph.nodes.find((node) => node.id === 'model')!.failurePolicy = { maxAttempts: 5 };
      const plan = compileGraphPlan(source);
      const api = service(adapter(plan), store, {
        id: 'mixed-retry-fixture',
        async generate() {
          throw new Error('first call failed');
        }
      });
      const run = await submit(api, '"hello"', 10, 2);
      await api.dispatchAll(1);
      const claim = await fresh.claimDispatch({ workerId: 'lost', leaseTtlMs: 1000, now });
      expect(claim?.call.input.graphRequest).toMatchObject({ maxAttempts: 1 });
      currentTime = new Date(now.getTime() + 1500);
      await service(adapter(plan), fresh).recover();
      expect(await api.dispatchAll()).toBe(0);
      expect((await fresh.getRun(run.id))?.status).toBe('failed');
      expect(
        (await fresh.listCalls(run.id)).reduce((sum, call) => sum + call.attemptCount, 0)
      ).toBe(2);
    });

    it('enforces a shorter graph wall deadline before dispatching pending work', async () => {
      const source = structuredClone(modelPlan().definition);
      source.graph.limits.maxWallTimeSeconds = 1;
      const plan = compileGraphPlan(source),
        api = service(adapter(plan));
      const run = await submit(api);
      currentTime = new Date(now.getTime() + 2000);
      await service(adapter(plan), fresh).recover();
      expect(await api.dispatchAll()).toBe(0);
      expect(await fresh.getRun(run.id)).toMatchObject({
        status: 'failed',
        output: null,
        failure: { code: 'budget_exhausted' }
      });
    });

    it('refuses an expired graph call even when dispatch runs before recovery', async () => {
      const source = structuredClone(modelPlan().definition);
      source.graph.limits.maxWallTimeSeconds = 1;
      const plan = compileGraphPlan(source);
      let invocations = 0;
      const api = service(adapter(plan), store, {
        id: 'deadline-fixture',
        async generate() {
          invocations++;
          return { content: 'late', toolCalls: [] };
        }
      });
      const run = await submit(api);
      currentTime = new Date(now.getTime() + 2000);
      await api.dispatchAll();
      expect(invocations).toBe(0);
      expect(await fresh.getRun(run.id)).toMatchObject({
        status: 'failed',
        output: null,
        failure: { code: 'budget_exhausted' }
      });
    });

    it('fails an expanding checkpoint once and preserves its last persistable state', async () => {
      const branches = Array.from({ length: 20 }, (_, index) => `branch${index}`);
      const plan = compile(
        definition(
          [
            start(),
            {
              ...baseNode('fork'),
              kind: 'Parallel',
              config: { parallel: { branches, joinNodeId: 'join' } }
            },
            ...branches.map((name) => transform(name)),
            {
              ...baseNode('join'),
              kind: 'Join',
              config: { join: { sourceNodeId: 'fork', mode: 'all', branches, merges: [] } }
            },
            end()
          ],
          [
            edge('start', 'fork'),
            ...branches.flatMap((name) => [
              edge('fork', name, name),
              edge(name, 'join', 'success', name)
            ]),
            edge('join', 'end')
          ]
        )
      );
      const api = service(adapter(plan));
      const run = await submit(api, JSON.stringify('x'.repeat(300_000)));
      const failed = (await fresh.getRun(run.id))!;
      expect(failed).toMatchObject({
        status: 'failed',
        failure: { code: 'budget_exhausted' },
        output: null
      });
      expect((await fresh.listEvents(run.id, 0, 100)).events.at(-1)?.payload).toEqual({
        code: 'graph_state_budget'
      });
      await service(adapter(plan), fresh).recover();
      expect((await fresh.getRun(run.id))?.driverVersion).toBe(failed.driverVersion);
      expect(await api.dispatchAll()).toBe(0);
    });

    it('fails an unknown external effect even if the node declares a default value', async () => {
      const source = definition(
        [
          start(),
          {
            ...baseNode('model'),
            kind: 'ModelCall',
            config: { modelCall: { modelDependencyId: 'model' } },
            outputs: [{ name: 'value', schemaRef: '#/schemas/text' }],
            failurePolicy: {
              mode: 'defaultValue',
              defaults: [{ output: 'value', value: { kind: 'string', string: 'fake success' } }]
            }
          },
          end(ref('model.value'))
        ],
        [edge('start', 'model'), edge('model', 'end')]
      );
      source.dependencyRequirements = [
        { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
      ];
      const plan = compile(source),
        base = adapter(plan),
        port = {
          ...base,
          async prepare(...args: Parameters<GraphExecutionPort['prepare']>) {
            return { ...(await base.prepare(...args)), sideEffect: 'external-unknown' as const };
          }
        };
      const api = service(port),
        run = await submit(api);
      const claim = await fresh.claimDispatch({ workerId: 'lost', leaseTtlMs: 1000, now });
      if (!claim) throw new Error('Missing call');
      await api.submitReceipt(claim.attempt.id, {
        attemptId: claim.attempt.id,
        leaseGeneration: 1,
        outcome: 'external-unknown',
        error: { code: 'lost', message: 'remote completion unknown' }
      });
      expect(await fresh.getRun(run.id)).toMatchObject({
        status: 'failed',
        failure: { code: 'unknown_side_effect' },
        output: null
      });
    });

    it('refuses a changed graph plan on restart instead of interpreting old state under it', async () => {
      const plan = modelPlan(),
        run = await submit(service(adapter(plan)));
      const changed = structuredClone(plan.definition);
      changed.graph.nodes.find((node) => node.kind === 'End')!.inputs[0]!.expression =
        literal('changed');
      const port = adapter(compileGraphPlan(changed));
      await expect(service(port, fresh).recover()).rejects.toThrow(/plan/);
      expect((await fresh.getRun(run.id))?.status).toBe('running');
      expect((await fresh.listCalls(run.id))[0]?.attemptCount).toBe(0);
    });
  });
}
