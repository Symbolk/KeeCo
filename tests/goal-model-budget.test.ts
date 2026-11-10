import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { MemoryBudgetReservations } from '@keeco/quota';
import {
  createProviderModelClient,
  type InvocationContext,
  type ModelClient,
  type RunRecord
} from '@keeco/agent-runtime';
import { withGoalModelBudget, createGoalModelBudgetResolver } from '@keeco/execution-plane';
import type { AuthorizedNativeBinding } from '@keeco/model-gateway';
import {
  createMemorySessionCore,
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  SessionGoalContinuation
} from '@keeco/session';

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
const invocation = (runId = newEntityId()): InvocationContext => ({
  runId,
  callId: newEntityId(),
  attemptId: newEntityId(),
  generation: 1,
  bindingDigest: null,
  principal: {
    tenantId: 'tenant',
    workspaceId: 'workspace',
    subjectId: 'owner',
    subjectKind: 'user',
    source: 'automation'
  },
  modelIdentifier: 'fixture',
  modelCatalogId: null,
  modelSemanticDigest: null,
  agentReleaseId: null,
  tool: null
});
const binding = {
  model: { contextLength: 40, maxOutputTokens: 20 },
  provider: {},
  route: { protocol: 'openai.chat' }
} as unknown as AuthorizedNativeBinding;
const request = (context = invocation()) => ({
  invocation: context,
  transcript: [{ role: 'user' as const, content: 'Read the project' }],
  tools: [],
  stream: false
});
const usage = { promptTokens: 30, completionTokens: 10, totalTokens: 40 };
const grant = { tenantId: 'tenant', goalId: newEntityId(), maxTokens: 100 };

async function upstream(withUsage = true) {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'checked' }, finish_reason: 'stop' }],
          ...(withUsage
            ? { usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 } }
            : {})
        })
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('test server missing');
  const client = createProviderModelClient({
    protocol: 'openai.chat',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    model: 'fixture',
    apiKey: 'isolated-fixture'
  });
  return { client, bodies };
}

describe('goal model token reservations', () => {
  it('bounds actual HTTP requests, settles provider usage and refuses the next wire without replenishing over time', async () => {
    const f = await upstream();
    let clock = 0;
    const reservations = new MemoryBudgetReservations(() => clock);
    const exhausted = vi.fn(async () => {});
    const client = withGoalModelBudget(f.client, binding, {
      resolve: async () => ({ ...grant, exhausted }),
      reservations
    });
    expect((await client.generate(request())).usage).toEqual(usage);
    await client.generate(request());
    clock += 366 * 86_400_000;
    await reservations.collectExpired();
    await expect(client.generate(request())).rejects.toMatchObject({
      code: 'goal_token_budget_exhausted'
    });
    expect(f.bodies).toHaveLength(2);
    expect(f.bodies.every((body) => body.max_tokens === 20)).toBe(true);
    expect(exhausted).toHaveBeenCalledTimes(1);
  });

  it('keeps missing usage reserved instead of silently billing zero', async () => {
    const f = await upstream(false);
    const reservations = new MemoryBudgetReservations();
    const client = withGoalModelBudget(f.client, binding, {
      resolve: async () => grant,
      reservations
    });
    await client.generate(request());
    await expect(client.generate(request())).rejects.toMatchObject({
      code: 'goal_token_budget_exhausted'
    });
    expect(f.bodies).toHaveLength(1);
    expect((await reservations.pending()).map((row) => row.amount)).toEqual([60]);
  });

  it('funds every inference retry, retaining prior attempts whose usage is unknown', async () => {
    const reservations = new MemoryBudgetReservations();
    const inner: ModelClient = {
      id: 'two-wires',
      generate: async (req) => {
        await req.beforeInferenceDispatch!(req);
        await req.beforeInferenceDispatch!(req);
        return {
          content: 'done',
          toolCalls: [],
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
        };
      }
    };
    const client = withGoalModelBudget(inner, binding, {
      resolve: async () => ({ ...grant, maxTokens: 120 }),
      reservations
    });
    await client.generate(request());
    expect((await reservations.pending()).map((row) => row.amount)).toEqual([60]);
    await expect(client.generate(request())).rejects.toMatchObject({
      code: 'goal_token_budget_exhausted'
    });
  });

  it('serializes concurrent reservations from different runs under one goal', async () => {
    const reservations = new MemoryBudgetReservations();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let wires = 0;
    const inner: ModelClient = {
      id: 'concurrent',
      generate: async (req) => {
        await req.beforeInferenceDispatch!(req);
        wires++;
        await gate;
        return { content: 'ok', toolCalls: [], usage };
      }
    };
    const client = withGoalModelBudget(inner, binding, {
      resolve: async () => grant,
      reservations
    });
    const results = Promise.allSettled([client.generate(request()), client.generate(request())]);
    try {
      await vi.waitFor(() => expect(wires).toBe(1));
    } finally {
      release();
    }
    expect((await results).filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  });

  it('does not reserve before authorization succeeds and does not invent capacity', async () => {
    const reservations = new MemoryBudgetReservations();
    const inner: ModelClient = {
      id: 'guarded',
      generate: async (req) => {
        await req.beforeInferenceDispatch!(req);
        return { content: 'ok', toolCalls: [], usage };
      }
    };
    const client = withGoalModelBudget(inner, binding, {
      resolve: async () => grant,
      reservations
    });
    await expect(
      client.generate({
        ...request(),
        beforeInferenceDispatch: async () => {
          throw Error('authorization changed');
        }
      })
    ).rejects.toThrow('authorization changed');
    expect(await reservations.pending()).toEqual([]);
    await expect(
      withGoalModelBudget(
        inner,
        { ...binding, model: { ...binding.model, contextLength: null } },
        { resolve: async () => grant, reservations }
      ).generate(request())
    ).rejects.toMatchObject({ code: 'goal_token_budget_unverifiable' });
  });

  it('rejects fractional capacity even when its sum would be an integer', async () => {
    const f = await upstream();
    const reservations = new MemoryBudgetReservations();
    const client = withGoalModelBudget(
      f.client,
      { model: { contextLength: 40.5, maxOutputTokens: 19.5 } },
      {
        resolve: async () => grant,
        reservations
      }
    );
    await expect(client.generate(request())).rejects.toMatchObject({
      code: 'goal_token_budget_unverifiable'
    });
    expect(f.bodies).toHaveLength(0);
    expect(await reservations.pending()).toEqual([]);
  });

  it('keeps invalid or unsettled provider usage conservative', async () => {
    const reservations = new MemoryBudgetReservations();
    const client = withGoalModelBudget(
      {
        id: 'invalid-usage',
        generate: async (req) => {
          await req.beforeInferenceDispatch!(req);
          return { content: 'ok', toolCalls: [], usage: { ...usage, totalTokens: -1 } };
        }
      },
      binding,
      { resolve: async () => grant, reservations }
    );
    await expect(client.generate(request())).rejects.toMatchObject({
      code: 'goal_token_budget_usage_invalid'
    });
    expect((await reservations.pending())[0]?.amount).toBe(60);
  });
});

it('uses accepted goal provenance for root and child runs, stops the goal on insufficient budget, and ignores ordinary user text', async () => {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const runId = newEntityId(),
    sessionId = newEntityId();
  const actor = { type: 'human' as const, id: 'owner' };
  const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
  await store.createSession({
    ...scope,
    sessionId,
    ownerType: 'human',
    ownerId: actor.id,
    title: 'Goal',
    now: new Date()
  });
  const service = new SessionService({
    store,
    admission,
    execution: {
      preflight: async () => ({ ok: true }),
      submitRun: async () => ({ outcome: 'created', runId }),
      cancelRun: async () => true
    }
  });
  const engine = new SessionGoalContinuation({ store, goals: store, sessions: service });
  const goal = await engine.createGoal(scope, sessionId, {
    goalId: newEntityId(),
    actor,
    objective: 'Finish coding',
    stopEpoch: 0,
    quota: { maxWakes: 10, maxTokens: 100 },
    continuationPolicy: { intervalMs: 1000 },
    nextWake: new Date(0),
    now: new Date()
  });
  expect(await engine.wakeDue()).toEqual([{ goalId: goal.id, outcome: 'woken' }]);
  const [input] = await admission.listInputs(scope, sessionId);
  const run = {
    id: runId,
    ...scope,
    binding: null,
    input: { sessionContext: { sessionId, answeringInputSeq: input!.inputSeq } }
  } as unknown as RunRecord;
  const childId = newEntityId();
  const child = {
    ...run,
    id: childId,
    input: {
      ...run.input,
      sessionContext: {
        ...run.input.sessionContext!,
        answeringInputSeq: undefined,
        parentRunId: runId
      }
    }
  } as unknown as RunRecord;
  const runs = new Map([
    [runId, run],
    [childId, child]
  ]);
  const resolve = createGoalModelBudgetResolver({
    runs: { getRun: async (id) => runs.get(id) ?? null },
    admission,
    goals: store
  });
  expect(await resolve(invocation(childId))).toMatchObject({ goalId: goal.id, maxTokens: 100 });
  await expect(resolve({ ...invocation(runId), sessionId: newEntityId() })).rejects.toMatchObject({
    code: 'goal_token_budget_invalid'
  });
  await expect(resolve({ ...invocation(runId), bindingDigest: 'changed' })).rejects.toMatchObject({
    code: 'goal_token_budget_invalid'
  });
  const boundRun = {
    ...run,
    binding: { closureDigest: 'retained', principal: { subject: { id: 'owner', kind: 'user' } } }
  } as unknown as RunRecord;
  runs.set(runId, boundRun);
  await expect(
    resolve({
      ...invocation(runId),
      bindingDigest: 'retained',
      principal: { ...invocation().principal, subjectId: 'another-owner' }
    })
  ).rejects.toMatchObject({ code: 'goal_token_budget_invalid' });
  expect(
    await resolve({ ...invocation(runId), sessionId, bindingDigest: 'retained' })
  ).toMatchObject({ goalId: goal.id });
  runs.set(runId, run);
  const f = await upstream();
  const client = withGoalModelBudget(f.client, binding, {
    resolve,
    reservations: new MemoryBudgetReservations()
  });
  await client.generate(request(invocation(runId)));
  await client.generate(request(invocation(childId)));
  await expect(client.generate(request(invocation(runId)))).rejects.toMatchObject({
    code: 'goal_token_budget_exhausted'
  });
  expect((await store.getGoal(scope, sessionId, goal.id))?.status).toBe('budget_exhausted');
  expect(
    (await store.listEvents(scope, sessionId, {})).events.find((e) => e.type === 'goal.stopped')
      ?.payload
  ).toMatchObject({ reason: 'quota_model_tokens', maxTokens: 100 });
  const token = await service.createDraft(scope.tenantId, actor);
  const human = await service.submit(scope, actor, {
    sessionId,
    submissionToken: token.submissionToken,
    kind: 'queue',
    content: { text: 'hello', goalId: goal.id }
  });
  if (!human.ok) throw Error(human.message);
  run.input.sessionContext!.answeringInputSeq = human.inputSeq;
  expect(await resolve(invocation(runId))).toBeNull();
  await expect(
    resolve({ ...invocation(childId), principal: { ...invocation().principal, tenantId: 'other' } })
  ).rejects.toMatchObject({ code: 'goal_token_budget_invalid' });
});
