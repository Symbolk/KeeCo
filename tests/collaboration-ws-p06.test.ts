import { afterEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import {
  CollaborationService,
  CollaborationContextService,
  InMemoryCollaborationStore,
  approvalDecisionDigest,
  type PublishedAgentResolver
} from '@keeco/collaboration';
import { createPlatformRuntime, type PlatformRuntime } from '../apps/api/src/runtime.js';
import {
  RUNTIME_PROTOCOL,
  entryPlanPlugins,
  projectedLegacyRunView,
  registerCollaborationWebSockets,
  toLegacyRunView
} from '../apps/api/src/collaboration-ws.js';

/**
 * P06 legacy runtime commands: input.provide, approval.decide, input.append,
 * plan.draft/get/confirm and context.compact over real sockets. Ack payloads
 * are asserted field-for-field against the legacy client transports
 * (collaborationRuntime.ts / entryPlans.ts): interaction binding, idempotent
 * receipts and lifecycle frames the old client validates strictly.
 */

const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
const ADAPTIVE_REVISION = `sha256:${'a'.repeat(64)}`;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

it('maps only the unchanged client Office selection to the canonical installed plugin key', () => {
  expect(
    entryPlanPlugins({
      collaborationPluginIds: ['keeco.office.office', 'another-plugin'],
      agentOverrides: [
        {
          agentId: 'agent-office',
          addPluginIds: ['keeco.office.office'],
          excludePluginIds: ['another-plugin']
        }
      ]
    })
  ).toEqual({
    collaborationPluginIds: ['keeco-office', 'another-plugin'],
    agentOverrides: [
      {
        agentId: 'agent-office',
        addPluginIds: ['keeco-office'],
        excludePluginIds: ['another-plugin']
      }
    ]
  });
  expect(
    entryPlanPlugins({ collaborationPluginIds: ['keeco.office.office.other'], agentOverrides: [] })
  ).toMatchObject({ collaborationPluginIds: ['keeco.office.office.other'] });
  expect(entryPlanPlugins({ collaborationPluginIds: [42], agentOverrides: [] })).toBeNull();
});

interface Stack {
  runs: AgentRunService;
  runStore: InMemoryRunStore;
  app: FastifyInstance;
  url: (path: string) => string;
  collab: CollaborationService;
  runtime: PlatformRuntime;
  close: () => Promise<void>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStack(
  model: ModelClient = new EchoModelAdapter(),
  withContext = false,
  publishedAgents?: PublishedAgentResolver,
  executeOnKick = true
): Promise<Stack> {
  const runtime = await createPlatformRuntime(64);
  const makeId = () => newEntityId();
  const runStore = new InMemoryRunStore();
  const store = new InMemoryCollaborationStore();
  const context = withContext
    ? new CollaborationContextService(store, { allowTrustedLocal: true })
    : undefined;
  const runs = new AgentRunService({
    store: runStore,
    ...(context ? { contextReader: context } : {}),
    targets: [new LocalTrustedTarget(model, builtinTestCapabilities())],
    authority: 'ws-p06-test',
    scope: SCOPE,
    workerId: 'w1',
    leaseTtlMs: 60_000,
    now: () => new Date(),
    makeId
  });
  const collab = new CollaborationService({
    store,
    ...(context ? { context } : {}),
    runs,
    runLedger: runStore,
    scope: SCOPE,
    now: () => new Date(),
    makeId,
    publishedAgents: publishedAgents ?? {
      async resolve(input) {
        return { agentId: input.agentId, prompt: input.outerPrompt, tools: ['test.echo'] };
      }
    }
  });
  const app = Fastify({ logger: false });
  await app.register(websocket, {
    options: {
      handleProtocols: (protocols: Set<string>) =>
        protocols.has(RUNTIME_PROTOCOL) ? RUNTIME_PROTOCOL : false
    }
  });
  registerCollaborationWebSockets(app, {
    service: collab,
    monitor: runtime.monitor,
    kickExecution: () => {
      if (!executeOnKick) return;
      void (async () => {
        await runs.dispatchAll();
        await collab.reconcileAll();
      })().catch(() => {});
    },
    resolveRuntimeMode: ({ selection }) =>
      selection.id === 'mode-adaptive' &&
      (selection.revision === undefined || selection.revision === ADAPTIVE_REVISION)
        ? {
            key: 'adaptive',
            packageKey: 'orchestrator.adaptive',
            revision: ADAPTIVE_REVISION
          }
        : null
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  const stack: Stack = {
    runs,
    runStore,
    app,
    url: (path: string) => `ws://127.0.0.1:${address.port}${path}`,
    collab,
    runtime,
    close: async () => {
      await app.close();
      await runtime.close();
    }
  };
  cleanup.push(stack.close);
  return stack;
}

class TestSocket {
  readonly socket: WebSocket;
  private readonly frames: unknown[] = [];
  private readonly waiters: ((frame: unknown) => void)[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (raw: unknown) => {
      const data = typeof raw === 'string' ? raw : String(raw);
      let frame: unknown;
      try {
        frame = JSON.parse(data);
      } catch {
        frame = undefined;
      }
      const waiter = this.waiters.shift();
      if (waiter) waiter(frame);
      else this.frames.push(frame);
    });
  }

  static async connect(url: string, protocol: string): Promise<TestSocket> {
    const socket = new WebSocket(url, protocol);
    const client = new TestSocket(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', (error: Error) => reject(error));
    });
    return client;
  }

  send(frame: unknown): void {
    this.socket.send(JSON.stringify(frame));
  }

  private receive(): Promise<unknown> {
    const queued = this.frames.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async next(timeoutMs = 2000): Promise<Record<string, unknown>> {
    const frame = await Promise.race([this.receive(), sleep(timeoutMs).then(() => null)]);
    if (!frame || typeof frame !== 'object') throw new Error('timed out waiting for a frame');
    return frame as Record<string, unknown>;
  }

  async until(predicate: (frame: Record<string, unknown>) => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    const seen: Record<string, unknown>[] = [];
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`timed out waiting; saw ${JSON.stringify(seen)}`);
      const frame = await this.next(remaining);
      seen.push(frame);
      if (predicate(frame)) return seen;
    }
  }

  close(): void {
    this.socket.close();
  }
}

function command(id: string, type: string, payload: unknown, extra: Record<string, unknown> = {}) {
  return { version: 1, kind: 'command', type, id, scope: 'collaboration', ...extra, payload };
}

async function makeCollaboration(collab: CollaborationService): Promise<string> {
  const created = await collab.createCollaboration({
    kind: 'group',
    purpose: 'general',
    title: 'p06 suite',
    ownerId: 'user-1'
  });
  return created.id;
}

async function makeRun(collab: CollaborationService, collaborationId: string, key: string) {
  const submitted = await collab.submitRun({
    collaborationId,
    requestKey: key,
    prompt: 'p06 run'
  });
  if (submitted.outcome !== 'created') throw new Error('expected created');
  return submitted.run;
}

describe('P06 legacy runtime commands', () => {
  it('treats the unchanged composer auto sentinel as default selection', async () => {
    const stack = await makeStack();
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command('auto-model-run', 'message.send', {
        requestKey: 'auto-model-run',
        modelPreference: 'auto',
        input: { text: 'Use the default model' }
      })
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'auto-model-run')).at(
      -1
    )!;
    expect(result['kind']).toBe('ack');
    const payload = result['payload'] as Record<string, unknown>;
    const run = (await stack.collab.listOuterRuns(String(payload['collaborationId']), 10))[0];
    expect(run?.model).toBeUndefined();
    socket.close();
  });

  it.each(['run.start', 'message.send'])(
    'creates a durable collaboration for a first %s without a scope',
    async (type) => {
      const stack = await makeStack();
      const first = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await first.next();
      first.send(
        command('first-run-key', type, {
          requestKey: 'first-run-key',
          purpose: 'general',
          input: { text: 'Create the collaboration with this first run' }
        })
      );
      const admitted = (
        await first.until((frame) => frame['correlationId'] === 'first-run-key')
      ).at(-1)!;
      expect(admitted['kind']).toBe('ack');
      const payload = admitted['payload'] as Record<string, unknown>;
      const collaborationId = String(payload['collaborationId']);
      expect(collaborationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
      expect((await stack.collab.getCollaboration(collaborationId))?.title).toBe(
        'Create the collaboration with this first r…'
      );
      expect(await stack.collab.listOuterRuns(collaborationId, 10)).toHaveLength(1);
      first.close();

      const retry = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await retry.next();
      retry.send(
        command('first-run-key', type, {
          requestKey: 'first-run-key',
          purpose: 'general',
          input: { text: 'Create the collaboration with this first run' }
        })
      );
      const replayed = (
        await retry.until((frame) => frame['correlationId'] === 'first-run-key')
      ).at(-1)!;
      expect(replayed['kind']).toBe('ack');
      expect((replayed['payload'] as Record<string, unknown>)['collaborationId']).toBe(
        collaborationId
      );
      expect(await stack.collab.listOuterRuns(collaborationId, 10)).toHaveLength(1);
      retry.close();
    }
  );

  it.each(['run.start', 'message.send'])(
    'refuses a %s plugin choice without a published Agent instead of silently running free',
    async (type) => {
      const stack = await makeStack();
      const collaborationId = await makeCollaboration(stack.collab);
      const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await socket.next();
      socket.send(
        command(
          'free-plugin',
          type,
          {
            requestKey: 'free-plugin',
            capabilityMode: 'manual',
            plugins: { collaborationPluginIds: ['plugin-one'], agentOverrides: [] },
            input: { text: 'Use my selected plugin' }
          },
          { collaborationId }
        )
      );
      const result = (await socket.until((frame) => frame['correlationId'] === 'free-plugin')).at(
        -1
      )!;
      expect(result['kind']).toBe('error');
      expect(result['payload']).toMatchObject({ code: 'plugin_selection_requires_agent' });
      socket.send(
        command(
          'free-plugin',
          type,
          {
            requestKey: 'free-plugin',
            capabilityMode: 'manual',
            plugins: { collaborationPluginIds: ['plugin-one'], agentOverrides: [] },
            input: { text: 'Use my selected plugin' }
          },
          { collaborationId }
        )
      );
      const retry = (await socket.until((frame) => frame['correlationId'] === 'free-plugin')).at(
        -1
      )!;
      expect(retry['payload']).toMatchObject({ code: 'plugin_selection_requires_agent' });
      expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
      socket.close();
    }
  );

  it('confirms an explicit plugin choice through the published Agent plan and replays one run', async () => {
    const plugin = {
      pluginKey: 'plugin-one',
      capability: 'plugin.plugin-one',
      definitionRevisionDigest: `sha256:${'1'.repeat(64)}`,
      providerRevisionId: 'provider-revision-1',
      providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
      providerKind: 'package' as const,
      providerProtocol: 'mcp' as const,
      sourceId: 'source-1',
      sourceRevisionId: 'source-revision-1',
      sourceRevisionDigest: `sha256:${'4'.repeat(64)}`,
      interfaceSchemaDigest: `sha256:${'5'.repeat(64)}`,
      policyDigest: `sha256:${'6'.repeat(64)}`,
      allowedOperations: ['search.query']
    };
    const stack = await makeStack(new EchoModelAdapter(), false, {
      async resolve({ agentId, outerPrompt }) {
        return {
          agentId,
          prompt: outerPrompt,
          tools: [plugin.capability, 'test.echo'],
          plugins: [plugin],
          pin: {
            installationId: 'inst-plugin',
            installationVersion: 1,
            releaseId: 'release-plugin',
            revisionId: 'revision-plugin',
            revisionDigest: `sha256:${'7'.repeat(64)}`
          }
        };
      }
    });
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'unplanned-agent-plugin',
        'message.send',
        {
          requestKey: 'unplanned-agent-plugin',
          agentId: 'agent-plugin',
          input: { text: 'No plan' }
        },
        { collaborationId }
      )
    );
    const unplanned = (
      await socket.until((frame) => frame['correlationId'] === 'unplanned-agent-plugin')
    ).at(-1)!;
    expect(unplanned['kind']).toBe('error');
    expect(unplanned['payload']).toMatchObject({ code: 'plugin_plan_required' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
    const selection = {
      requestKey: 'selected-plugin',
      agentId: 'agent-plugin',
      capabilityMode: 'manual',
      plugins: { collaborationPluginIds: ['plugin-one'], agentOverrides: [] },
      input: { text: 'Use one plugin' }
    };
    socket.send(command('selected-plugin', 'message.send', selection, { collaborationId }));
    const first = (await socket.until((frame) => frame['correlationId'] === 'selected-plugin')).at(
      -1
    )!;
    expect(first['kind']).toBe('ack');
    const firstPayload = first['payload'] as Record<string, unknown>;
    expect(String(firstPayload['runId'])).toBeTruthy();
    expect(firstPayload['run']).toMatchObject({
      capabilityMode: 'manual',
      plugins: selection.plugins,
      requestedPlugins: selection.plugins
    });
    const [run] = await stack.collab.listOuterRuns(collaborationId, 10);
    expect(run?.branches?.[0]?.tools).toEqual(['test.echo', plugin.capability]);
    expect(run?.requestKey).toMatch(/^plan-confirm:[0-9a-f-]{36}:r1$/);
    expect(await projectedLegacyRunView(stack.collab, run!)).toMatchObject({
      capabilityMode: 'manual',
      plugins: selection.plugins
    });

    socket.send(command('selected-plugin-retry', 'message.send', selection, { collaborationId }));
    const replay = (
      await socket.until((frame) => frame['correlationId'] === 'selected-plugin-retry')
    ).at(-1)!;
    expect(replay['kind']).toBe('ack');
    expect((replay['payload'] as Record<string, unknown>)['runId']).toBe(firstPayload['runId']);
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toHaveLength(1);
    socket.close();
  });

  it('seals an input.append plugin choice through the Agent plan instead of silently omitting it', async () => {
    const plugin = {
      pluginKey: 'plugin-one',
      capability: 'plugin.plugin-one',
      definitionRevisionDigest: `sha256:${'1'.repeat(64)}`,
      providerRevisionId: 'provider-revision-1',
      providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
      providerKind: 'package' as const,
      providerProtocol: 'mcp' as const,
      sourceId: 'source-1',
      sourceRevisionId: 'source-revision-1',
      sourceRevisionDigest: `sha256:${'4'.repeat(64)}`,
      interfaceSchemaDigest: `sha256:${'5'.repeat(64)}`,
      policyDigest: `sha256:${'6'.repeat(64)}`,
      allowedOperations: ['search.query']
    };
    const stack = await makeStack(new EchoModelAdapter(), false, {
      async resolve({ agentId, outerPrompt }) {
        return {
          agentId,
          prompt: outerPrompt,
          tools: [plugin.capability, 'test.echo'],
          plugins: [plugin],
          pin: {
            installationId: 'inst-plugin',
            installationVersion: 1,
            releaseId: 'release-plugin',
            revisionId: 'revision-plugin',
            revisionDigest: `sha256:${'7'.repeat(64)}`
          }
        };
      }
    });
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    const selection = { collaborationPluginIds: ['plugin-one'], agentOverrides: [] };
    const input = { text: 'Use one plugin in queued input' };
    const payload = {
      mode: 'queue',
      source: 'composer',
      clientMessageId: 'append-plugin-1',
      capabilityMode: 'manual',
      plugins: selection,
      input
    };
    socket.send(command('append-no-agent', 'input.append', payload, { collaborationId }));
    const noAgent = (
      await socket.until((frame) => frame['correlationId'] === 'append-no-agent')
    ).at(-1)!;
    expect(noAgent['payload']).toMatchObject({ code: 'plugin_selection_requires_agent' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);

    socket.send(
      command(
        'append-no-mode',
        'input.append',
        { ...payload, agentId: 'agent-plugin', capabilityMode: undefined },
        { collaborationId }
      )
    );
    const noMode = (await socket.until((frame) => frame['correlationId'] === 'append-no-mode')).at(
      -1
    )!;
    expect(noMode['payload']).toMatchObject({ code: 'plugin_selection_requires_capability_mode' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);

    socket.send(
      command(
        'append-plugin',
        'input.append',
        { ...payload, agentId: 'agent-plugin' },
        { collaborationId }
      )
    );
    const accepted = (await socket.until((frame) => frame['correlationId'] === 'append-plugin')).at(
      -1
    )!;
    expect(accepted['kind']).toBe('ack');
    expect(accepted['payload']).toMatchObject({ status: 'promoted', requestedMode: 'queue' });
    const [run] = await stack.collab.listOuterRuns(collaborationId, 10);
    expect(run?.branches?.[0]?.tools).toEqual(['test.echo', plugin.capability]);
    expect(run?.requestKey).toMatch(/^plan-confirm:[0-9a-f-]{36}:r1$/);
    expect(await projectedLegacyRunView(stack.collab, run!)).toMatchObject({
      capabilityMode: 'manual',
      plugins: selection
    });

    socket.send(
      command(
        'append-plugin-retry',
        'input.append',
        { ...payload, agentId: 'agent-plugin' },
        { collaborationId }
      )
    );
    const replay = (
      await socket.until((frame) => frame['correlationId'] === 'append-plugin-retry')
    ).at(-1)!;
    expect(replay['kind']).toBe('ack');
    expect((replay['payload'] as Record<string, unknown>)['sourceRunId']).toBe(run?.id);
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toHaveLength(1);
    socket.close();
  });

  it('refuses auto-mode plugin choices without a published Agent', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'auto-plugin',
        'message.send',
        {
          capabilityMode: 'auto',
          plugins: { collaborationPluginIds: ['plugin-one'], agentOverrides: [] },
          input: { text: 'Try my selected plugin' }
        },
        { collaborationId }
      )
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'auto-plugin')).at(
      -1
    )!;
    expect(result['kind']).toBe('error');
    expect(result['payload']).toMatchObject({ code: 'plugin_selection_requires_agent' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
    socket.close();
  });

  it('does not discard explicit plugins when the capability mode is omitted', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'plugin-no-mode',
        'message.send',
        {
          agentId: 'agent-plugin',
          plugins: { collaborationPluginIds: ['plugin-one'], agentOverrides: [] },
          input: { text: 'Do not silently omit this plugin' }
        },
        { collaborationId }
      )
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'plugin-no-mode')).at(
      -1
    )!;
    expect(result['kind']).toBe('error');
    expect(result['payload']).toMatchObject({ code: 'plugin_selection_requires_capability_mode' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
    socket.close();
  });

  it('auto mode admits selected and other published Agent plugins through a pinned plan', async () => {
    const plugin = (key: string) => ({
      pluginKey: key,
      capability: `plugin.${key}`,
      definitionRevisionDigest: `sha256:${'1'.repeat(64)}`,
      providerRevisionId: `provider-${key}`,
      providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
      providerKind: 'package' as const,
      providerProtocol: 'mcp' as const,
      sourceId: `source-${key}`,
      sourceRevisionId: `source-revision-${key}`,
      sourceRevisionDigest: `sha256:${'4'.repeat(64)}`,
      interfaceSchemaDigest: `sha256:${'5'.repeat(64)}`,
      policyDigest: `sha256:${'6'.repeat(64)}`,
      allowedOperations: ['search.query']
    });
    const stack = await makeStack(new EchoModelAdapter(), false, {
      async resolve({ agentId, outerPrompt }) {
        return {
          agentId,
          prompt: outerPrompt,
          tools: ['test.echo', 'plugin.plugin-one', 'plugin.plugin-two'],
          plugins: [plugin('plugin-one'), plugin('plugin-two')],
          pin: {
            installationId: 'inst-auto',
            installationVersion: 1,
            releaseId: 'release-auto',
            revisionId: 'revision-auto',
            revisionDigest: `sha256:${'7'.repeat(64)}`
          }
        };
      }
    });
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    const selection = { collaborationPluginIds: ['plugin-one'], agentOverrides: [] };
    socket.send(
      command(
        'auto-agent',
        'message.send',
        {
          requestKey: 'auto-agent',
          agentId: 'agent-auto',
          capabilityMode: 'auto',
          plugins: selection,
          input: { text: 'Use available capabilities' }
        },
        { collaborationId }
      )
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'auto-agent')).at(-1)!;
    expect(result['kind']).toBe('ack');
    expect(result['payload']).toMatchObject({
      run: { capabilityMode: 'auto', plugins: selection, requestedPlugins: selection }
    });
    const [run] = await stack.collab.listOuterRuns(collaborationId, 10);
    expect(run?.requestKey).toMatch(/^plan-confirm:[0-9a-f-]{36}:r1$/);
    expect(run?.branches?.[0]?.tools).toEqual([
      'test.echo',
      'plugin.plugin-one',
      'plugin.plugin-two'
    ]);
    socket.close();
  });

  it('answers a waiting planned run with its unchanged manual selection and refuses a changed one', async () => {
    const stack = await makeStack(
      new EchoModelAdapter(),
      false,
      {
        async resolve({ agentId, outerPrompt }) {
          return {
            agentId,
            prompt: outerPrompt,
            tools: ['test.echo'],
            pin: {
              installationId: 'inst-wait',
              installationVersion: 1,
              releaseId: 'release-wait',
              revisionId: 'revision-wait',
              revisionDigest: `sha256:${'8'.repeat(64)}`
            }
          };
        }
      },
      false
    );
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    const plugins = { collaborationPluginIds: [], agentOverrides: [] };
    socket.send(
      command(
        'planned-wait',
        'message.send',
        {
          agentId: 'agent-wait',
          capabilityMode: 'manual',
          plugins,
          input: { text: 'Choose destination' }
        },
        { collaborationId }
      )
    );
    const admitted = (await socket.until((frame) => frame['correlationId'] === 'planned-wait')).at(
      -1
    )!;
    expect(admitted['kind']).toBe('ack');
    const runId = String((admitted['payload'] as Record<string, unknown>)['runId']);
    expect(await stack.collab.askInput(runId, 'Which destination?')).toMatchObject({
      outcome: 'accepted'
    });
    socket.send(
      command(
        'changed-wait',
        'message.send',
        {
          capabilityMode: 'manual',
          plugins: { collaborationPluginIds: ['unapproved-plugin'], agentOverrides: [] },
          input: { text: 'Changed tools' }
        },
        { collaborationId }
      )
    );
    const refused = (await socket.until((frame) => frame['correlationId'] === 'changed-wait')).at(
      -1
    )!;
    expect(refused['kind']).toBe('error');
    expect(refused['payload']).toMatchObject({ code: 'plugin_selection_immutable' });
    socket.send(
      command(
        'same-wait',
        'message.send',
        {
          capabilityMode: 'manual',
          plugins,
          input: { text: 'PostgreSQL' }
        },
        { collaborationId }
      )
    );
    const answered = (await socket.until((frame) => frame['correlationId'] === 'same-wait')).at(
      -1
    )!;
    expect(answered['kind']).toBe('ack');
    expect(answered['payload']).toMatchObject({ sourceRunId: runId, status: 'applied' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toHaveLength(1);
    socket.close();
  });

  it('projects the durable model answer into the legacy run result', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const submitted = await stack.collab.submitRun({
      collaborationId,
      requestKey: 'legacy-answer',
      prompt: 'Show the answer'
    });
    expect(submitted.outcome).toBe('created');
    if (submitted.outcome !== 'created') return;
    await stack.runs.dispatchAll();
    const settled = await stack.collab.reconcile(submitted.run.id);
    expect(settled?.status).toBe('succeeded');
    const inner = await stack.runStore.getRun(settled!.innerRunId!);
    const projected = await projectedLegacyRunView(stack.collab, settled!);
    expect(projected['result']).toEqual({ answer: inner?.output });
  });

  it('persists an available runtime mode as a semantic run binding', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'available-mode',
        'run.start',
        {
          runtimeMode: { id: 'mode-adaptive', revision: ADAPTIVE_REVISION },
          input: { text: 'Run through the adaptive executor' }
        },
        { collaborationId }
      )
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'available-mode')).at(
      -1
    )!;
    expect(result['kind']).toBe('ack');
    const [run] = await stack.collab.listOuterRuns(collaborationId, 10);
    expect(run?.runtimeMode).toEqual({
      key: 'adaptive',
      packageKey: 'orchestrator.adaptive',
      revision: ADAPTIVE_REVISION
    });
    socket.close();
  });

  it.each(['run.start', 'message.send', 'input.append', 'plan.draft'])(
    'does not silently replace an unavailable mode through %s',
    async (type) => {
      const stack = await makeStack();
      const collaborationId = await makeCollaboration(stack.collab);
      const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await socket.next();
      socket.send(
        command(
          'unavailable-mode',
          type,
          {
            runtimeMode: { id: 'mode-selected' },
            goal: 'Run my mode',
            input: { text: 'Run' },
            message: 'Run',
            mode: 'queue'
          },
          { collaborationId }
        )
      );
      const result = (
        await socket.until((frame) => frame['correlationId'] === 'unavailable-mode')
      ).at(-1)!;
      expect(result['kind']).toBe('error');
      expect(result['payload']).toMatchObject({ code: 'runtime_mode_unavailable' });
      expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
      expect(await stack.runStore.listRuns(SCOPE, { limit: 10 })).toEqual([]);
      expect(await stack.collab.listMessages(collaborationId, { limit: 10 })).toEqual([]);
      socket.close();
    }
  );
  it.each([
    ['run.start', { modelPreference: { identifier: 'forged' } }],
    ['run.start', { modelParameters: { 'reasoning.effort': { value: 'high' } } }],
    ['message.send', { modelParameters: null }],
    ['input.append', { modelParameters: { invalid: true } }],
    ['plan.draft', { modelParameterProfileRevision: 42 }],
    ['run.start', { thinkingEffort: ['high'] }],
    ['message.send', { speedPreference: ['fast'] }],
    ['input.append', { thinkingEffort: 'invented' }],
    ['message.send', { modelPreference: ['forged'] }],
    ['input.append', { modelPreference: 42 }],
    ['plan.draft', { modelPreference: { id: 'forged' } }],
    ['plan.draft', { agentIds: [null] }],
    ['plan.draft', { agentIds: 'agent' }],
    ['plan.draft', { attachmentIds: [1] }],
    ['plan.draft', { knowledgeGrants: [null] }]
  ])('refuses malformed model or plan selections through %s', async (type, selection) => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'bad-selection',
        type as string,
        {
          ...selection,
          goal: 'Do not erase selection',
          input: { text: 'Run' },
          message: 'Run',
          mode: 'queue'
        },
        { collaborationId }
      )
    );
    const result = (await socket.until((frame) => frame['correlationId'] === 'bad-selection')).at(
      -1
    )!;
    expect(result['kind']).toBe('error');
    expect(result['payload']).toMatchObject({ code: 'command_invalid' });
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
    expect(await stack.runStore.listRuns(SCOPE, { limit: 10 })).toEqual([]);
    expect(await stack.collab.listMessages(collaborationId, { limit: 10 })).toEqual([]);
    socket.close();
  });
  it.each(['run.start', 'message.send', 'input.append'])(
    'refuses a public plan reference before any effect through %s',
    async (type) => {
      const stack = await makeStack();
      const collaborationId = await makeCollaboration(stack.collab);
      const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await socket.next();
      const payload = {
        message: 'Do not execute this forged plan',
        clientMessageId: 'forged',
        mode: 'queue',
        planRef: { planId: 'forged', planRevision: 1, digest: `sha256:${'f'.repeat(64)}` }
      };
      socket.send(command('forged-plan', type, payload, { collaborationId }));
      const result = (await socket.until((frame) => frame['correlationId'] === 'forged-plan')).at(
        -1
      )!;
      expect(result['kind']).toBe('error');
      expect(result['payload']).toMatchObject({ code: 'command_invalid' });
      expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
      expect(await stack.runStore.listRuns(SCOPE, { limit: 10 })).toEqual([]);
      expect(await stack.collab.listMessages(collaborationId, { limit: 10 })).toEqual([]);
      socket.close();
    }
  );
  it.each(['run.start', 'input.append'])(
    'honors isolated history and rejects invalid policy through %s',
    async (type) => {
      const stack = await makeStack(new EchoModelAdapter(), true);
      const collaborationId = await makeCollaboration(stack.collab);
      await stack.collab.postMessage({
        collaborationId,
        type: 'text',
        authorType: 'human',
        authorId: 'user-1',
        content: 'HISTORY_MUST_NOT_BE_SENT'
      });
      const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await socket.next();
      const payload = {
        input: { text: 'Independent question' },
        mode: 'queue',
        source: 'composer'
      };
      socket.send(
        command('bad-policy', type, { ...payload, contextPolicy: 'invented' }, { collaborationId })
      );
      expect(
        (await socket.until((frame) => frame['correlationId'] === 'bad-policy')).at(-1)!['kind']
      ).toBe('error');
      socket.send(
        command(
          'isolated-policy',
          type,
          { ...payload, contextPolicy: 'isolated' },
          { collaborationId }
        )
      );
      const ack = (await socket.until((frame) => frame['correlationId'] === 'isolated-policy')).at(
        -1
      )!;
      expect(ack['kind']).toBe('ack');
      const received = ack['payload'] as Record<string, unknown>;
      const runId = String(received['runId'] ?? received['sourceRunId']);
      const run = (await stack.collab.getOuterRun(runId))!;
      const native = (await stack.runStore.getRun(run.innerRunId!))!;
      expect(native.input.context).toBeTruthy();
      const calls = await stack.runStore.listCalls(native.id);
      expect(calls).toHaveLength(1);
      expect(JSON.stringify(calls[0]!.input)).not.toContain('HISTORY_MUST_NOT_BE_SENT');
      socket.close();
      await stack.runs.drain();
    }
  );

  it.each([
    { type: 'run.start', selection: { agentId: 'selected' }, agents: ['selected'] },
    { type: 'run.start', selection: { agentIds: ['selected'] }, agents: ['selected'] },
    { type: 'input.append', selection: { agentId: 'selected' }, agents: ['selected'] },
    {
      type: 'run.start',
      selection: { agentId: 'selected', agentIds: ['other', 'selected'] },
      agents: ['other', 'selected']
    }
  ])(
    'executes selected Agents from the original $type payload $selection',
    async ({ type, selection, agents }) => {
      const stack = await makeStack();
      const collaborationId = await makeCollaboration(stack.collab);
      const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
      await socket.next();
      socket.send(
        command(
          'selected-start',
          type,
          {
            ...selection,
            input: { text: '[use-tool] Execute selected Agent' },
            mode: 'queue',
            source: 'composer'
          },
          { collaborationId }
        )
      );
      const ack = (await socket.until((frame) => frame['correlationId'] === 'selected-start')).at(
        -1
      )!;
      expect(ack['kind']).toBe('ack');
      const payload = ack['payload'] as Record<string, unknown>;
      const runId = String(payload['runId'] ?? payload['sourceRunId']);
      const run = (await stack.collab.getOuterRun(runId))!;
      expect(run.branches?.map((branch) => branch.agentId)).toEqual(agents);
      socket.close();
      await stack.runs.drain();
      expect((await stack.collab.reconcile(run.id))?.status).toBe('succeeded');
      for (const branch of run.branches!)
        expect(
          (await stack.runStore.listCalls(branch.innerRunId!)).filter(
            (call) => call.kind === 'tool'
          )
        ).toHaveLength(1);
    }
  );

  it('persists the original run.start permission mode and refuses invalid modes', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'bad-mode',
        'run.start',
        { input: { text: 'hello' }, permissionMode: 'invented' },
        { collaborationId }
      )
    );
    expect(
      (await socket.until((frame) => frame['correlationId'] === 'bad-mode')).at(-1)!['kind']
    ).toBe('error');
    socket.send(
      command(
        'mode-start',
        'run.start',
        { input: { text: 'hello' }, permissionMode: 'always_ask' },
        { collaborationId }
      )
    );
    const ack = (await socket.until((frame) => frame['correlationId'] === 'mode-start')).at(-1)!;
    expect(ack['kind']).toBe('ack');
    const runId = (ack['payload'] as Record<string, unknown>)['runId'] as string;
    const run = await stack.collab.getOuterRun(runId);
    expect(run?.approvalMode).toBe('always_ask');
    expect((await stack.runStore.getRun(run!.innerRunId!))?.input.approvalMode).toBe('always_ask');
    socket.close();
    await stack.runs.drain();
  });

  it('approves the same native tool through the original socket protocol without restarting the run', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const submitted = await stack.collab.submitRun({
      collaborationId,
      requestKey: 'native-socket',
      prompt: '[use-tool] socket value',
      agents: ['first', 'second'],
      approvalMode: 'always_ask',
      principal: { subjectKind: 'user', subjectId: 'legacy-web', source: 'ws-session' }
    });
    if (submitted.outcome !== 'created') throw new Error('No run');
    await stack.runs.drain();
    const waiting = (await stack.collab.reconcile(submitted.run.id))!;
    const view = toLegacyRunView(waiting);
    const approval = view['approvalRequest'] as Record<string, unknown>;
    const action = approval['approve'] as Record<string, unknown>;
    expect(approval['review']).toMatchObject({ operation: 'test.echo', previewTruncated: false });
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'native-subscribe',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId }
      )
    );
    await socket.until(
      (frame) => frame['correlationId'] === 'native-subscribe' && frame['kind'] === 'ack'
    );
    socket.send(
      command(
        'native-approve',
        'approval.decide',
        {
          interactionId: approval['interactionId'],
          approved: true,
          decisionKey: action['decisionKey'],
          decisionDigest: action['decisionDigest'],
          expectedVersion: approval['expectedVersion']
        },
        { collaborationId, runId: waiting.id }
      )
    );
    const frames = await socket.until((frame) => frame['correlationId'] === 'native-approve');
    expect(frames.at(-1)!['kind']).toBe('ack');
    const resolvedView = (frame: Record<string, unknown>) => {
      const payload = frame['payload'] as Record<string, unknown> | undefined;
      const run = payload?.['run'] as Record<string, unknown> | undefined;
      const card = run?.['approvalRequest'] as Record<string, unknown> | undefined;
      return (
        frame['kind'] === 'event' &&
        run?.['runId'] === waiting.id &&
        card?.['interactionId'] !== approval['interactionId']
      );
    };
    if (!frames.some(resolvedView)) await socket.until(resolvedView);
    const native = waiting.waiting!.nativeCall!;
    expect(
      (await stack.runStore.listCalls(native.runId)).find((call) => call.id === native.callId)
        ?.approval?.status
    ).toBe('approved');
    expect((await stack.collab.getOuterRun(waiting.id))?.attemptCount).toBe(1);
    expect(
      (await stack.collab.getOuterRun(waiting.id))?.branches!.map((branch) => branch.innerRunId)
    ).toEqual(waiting.branches!.map((branch) => branch.innerRunId));
    socket.close();
    await stack.runs.drain();
  });

  it('projects pending input as inputRequests and resolves it via input.provide', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const run = await makeRun(stack.collab, collaborationId, 'p06-provide-1');
    const asked = await stack.collab.askInput(run.id, 'which database?');
    if (asked.outcome !== 'accepted') throw new Error('expected accepted');
    const waiting = asked.run.waiting;
    expect(waiting?.interactionId).toBeTruthy();
    expect(waiting?.expectedVersion).toBe(asked.run.version);

    // The run view carries the legacy inputRequests projection.
    const view = toLegacyRunView(asked.run);
    const inputRequests = view['inputRequests'] as Record<string, unknown>[];
    expect(inputRequests).toHaveLength(1);
    expect(inputRequests[0]).toMatchObject({
      type: 'input_request',
      status: 'pending',
      interactionId: waiting!.interactionId,
      prompt: 'which database?',
      expectedVersion: asked.run.version
    });
    expect(view['approvalRequest']).toBeUndefined();

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready

    // A stale expectedVersion never resolves the wait.
    socket.send(
      command(
        'cmd-provide-stale',
        'input.provide',
        {
          interactionId: waiting!.interactionId,
          answer: 'postgres',
          expectedVersion: asked.run.version + 9
        },
        { collaborationId, runId: run.id }
      )
    );
    const stale = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-provide-stale')
    ).at(-1)!;
    expect(stale['kind']).toBe('error');
    expect((stale['payload'] as Record<string, unknown>)['code']).toBe(
      'input_expected_run_mismatch'
    );
    expect((await stack.collab.getOuterRun(run.id))?.status).toBe('waiting_input');

    // The exact interaction binding resolves the run.
    socket.send(
      command(
        'cmd-provide-ok',
        'input.provide',
        {
          interactionId: waiting!.interactionId,
          answer: 'postgres',
          expectedVersion: asked.run.version
        },
        { collaborationId, runId: run.id }
      )
    );
    const accepted = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-provide-ok')
    ).at(-1)!;
    expect(accepted['kind']).toBe('ack');
    expect(accepted['runId']).toBe(run.id);
    expect((accepted['payload'] as Record<string, unknown>)['accepted']).toBe(true);
    const resolved = await stack.collab.getOuterRun(run.id);
    expect(resolved?.status).not.toBe('waiting_input');
    expect(resolved?.waiting).toBeNull();
    expect(resolved?.prompt).toContain('postgres');
    socket.close();
  });

  it('decides approvals with server-issued decision digests', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const run = await makeRun(stack.collab, collaborationId, 'p06-approval-1');
    const asked = await stack.collab.askApproval(run.id, 'ship this?');
    if (asked.outcome !== 'accepted') throw new Error('expected accepted');
    const waiting = asked.run.waiting!;

    const view = toLegacyRunView(asked.run);
    const approval = view['approvalRequest'] as Record<string, unknown>;
    expect(approval).toMatchObject({
      type: 'approval_request',
      status: 'pending',
      interactionId: waiting.interactionId,
      expectedVersion: asked.run.version
    });
    const approveAction = approval['approve'] as Record<string, unknown>;
    expect(approveAction['decisionDigest']).toBe(
      approvalDecisionDigest({
        runId: run.id,
        interactionId: waiting.interactionId!,
        expectedVersion: asked.run.version,
        decisionKey: 'approve'
      })
    );

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();

    // A forged digest never decides the approval.
    socket.send(
      command(
        'cmd-approval-forged',
        'approval.decide',
        {
          interactionId: waiting.interactionId,
          approved: true,
          decisionKey: 'approve',
          decisionDigest: '0'.repeat(64),
          expectedVersion: asked.run.version
        },
        { collaborationId, runId: run.id }
      )
    );
    const forged = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-approval-forged')
    ).at(-1)!;
    expect(forged['kind']).toBe('error');
    expect((forged['payload'] as Record<string, unknown>)['code']).toBe(
      'approval_decision_mismatch'
    );
    expect((await stack.collab.getOuterRun(run.id))?.status).toBe('waiting_input');

    // The genuine approve digest releases the run.
    socket.send(
      command(
        'cmd-approval-ok',
        'approval.decide',
        {
          interactionId: waiting.interactionId,
          approved: true,
          decisionKey: approveAction['decisionKey'],
          decisionDigest: approveAction['decisionDigest'],
          expectedVersion: asked.run.version
        },
        { collaborationId, runId: run.id }
      )
    );
    const accepted = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-approval-ok')
    ).at(-1)!;
    expect(accepted['kind']).toBe('ack');
    const released = await stack.collab.getOuterRun(run.id);
    expect(released?.status).not.toBe('waiting_input');
    expect(released?.waiting).toBeNull();
    socket.close();
  });

  it('rejects approvals to cancelled runs and rejects via the reject action', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const run = await makeRun(stack.collab, collaborationId, 'p06-approval-2');
    const asked = await stack.collab.askApproval(run.id, 'ship this?');
    if (asked.outcome !== 'accepted') throw new Error('expected accepted');
    const waiting = asked.run.waiting!;
    const rejectDigest = approvalDecisionDigest({
      runId: run.id,
      interactionId: waiting.interactionId!,
      expectedVersion: asked.run.version,
      decisionKey: 'reject'
    });

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'cmd-approval-reject',
        'approval.decide',
        {
          interactionId: waiting.interactionId,
          approved: false,
          decisionKey: 'reject',
          decisionDigest: rejectDigest,
          expectedVersion: asked.run.version
        },
        { collaborationId, runId: run.id }
      )
    );
    const accepted = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-approval-reject')
    ).at(-1)!;
    expect(accepted['kind']).toBe('ack');
    expect((await stack.collab.getOuterRun(run.id))?.status).toBe('cancelled');
    socket.close();
  });

  it('appends input: steer answers a waiting run, queue promotes to a new run', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const run = await makeRun(stack.collab, collaborationId, 'p06-append-1');
    const asked = await stack.collab.askInput(run.id, 'steer me');
    if (asked.outcome !== 'accepted') throw new Error('expected accepted');

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();

    // steer into the waiting run → applied receipt with the posted message id.
    socket.send(
      command(
        'cmd-append-steer',
        'input.append',
        { mode: 'steer', source: 'composer', clientMessageId: 'cm-1', input: { text: 'go left' } },
        { collaborationId, runId: run.id }
      )
    );
    const steered = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-append-steer')
    ).at(-1)!;
    expect(steered['kind']).toBe('ack');
    expect(steered['payload']).toMatchObject({
      accepted: true,
      created: true,
      collaborationId,
      clientMessageId: 'cm-1',
      requestedMode: 'steer',
      delivery: 'next_step',
      status: 'applied',
      sourceRunId: run.id,
      targetRunId: run.id
    });
    const steeredPayload = steered['payload'] as Record<string, unknown>;
    expect(String(steeredPayload['inputId'])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect((await stack.collab.getOuterRun(run.id))?.waiting).toBeNull();

    // steer without a waiting target → input_not_steerable.
    const other = await makeRun(stack.collab, collaborationId, 'p06-append-2');
    socket.send(
      command(
        'cmd-append-steer-running',
        'input.append',
        { mode: 'steer', source: 'composer', clientMessageId: '', input: { text: 'too late' } },
        { collaborationId, runId: other.id }
      )
    );
    const refused = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-append-steer-running')
    ).at(-1)!;
    expect(refused['kind']).toBe('error');
    expect((refused['payload'] as Record<string, unknown>)['code']).toBe('input_not_steerable');

    // queue with no waiting run promotes to a new run.
    socket.send(
      command(
        'cmd-append-queue',
        'input.append',
        {
          mode: 'queue',
          source: 'composer',
          clientMessageId: 'cm-2',
          input: { text: 'next task' }
        },
        { collaborationId }
      )
    );
    const promoted = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-append-queue')
    ).at(-1)!;
    expect(promoted['kind']).toBe('ack');
    const promotedPayload = promoted['payload'] as Record<string, unknown>;
    expect(promotedPayload).toMatchObject({
      accepted: true,
      collaborationId,
      clientMessageId: 'cm-2',
      requestedMode: 'queue',
      delivery: 'next_turn',
      status: 'promoted'
    });
    expect(String(promotedPayload['sourceRunId'])).toBeTruthy();
    socket.close();
  });

  it('drafts, reads and confirms entry plans with idempotent receipts', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();

    socket.send(
      command(
        'cmd-plan-draft',
        'plan.draft',
        { requestKey: 'plan-key-1', goal: 'ship the release' },
        { collaborationId }
      )
    );
    const drafted = (await socket.until((frame) => frame['correlationId'] === 'cmd-plan-draft')).at(
      -1
    )!;
    expect(drafted['kind']).toBe('ack');
    const plan = (drafted['payload'] as Record<string, unknown>)['plan'] as Record<string, unknown>;
    const ref = plan['ref'] as Record<string, unknown>;
    expect(String(ref['planId'])).toBeTruthy();
    expect(ref['planRevision']).toBe(1);
    expect(String(ref['digest'])).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan['supersedes']).toBeNull();
    const content = plan['content'] as Record<string, unknown>;
    expect(content).toMatchObject({
      goal: 'ship the release',
      collaborationId,
      contextPolicy: 'smart',
      permissionMode: 'on_demand'
    });
    expect(content['preferences']).toMatchObject({
      permissionMode: 'on_demand',
      thinkingEffort: 'standard',
      speedPreference: 'balanced'
    });

    // A replayed requestKey returns the same plan revision.
    socket.send(
      command(
        'cmd-plan-draft-replay',
        'plan.draft',
        { requestKey: 'plan-key-1', goal: 'ship the release' },
        { collaborationId }
      )
    );
    const replayed = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-plan-draft-replay')
    ).at(-1)!;
    const replayedPlan = (replayed['payload'] as Record<string, unknown>)['plan'] as Record<
      string,
      unknown
    >;
    expect((replayedPlan['ref'] as Record<string, unknown>)['digest']).toBe(ref['digest']);
    expect((replayed['payload'] as Record<string, unknown>)['created']).toBe(false);

    // plan.get round-trips the exact ref.
    socket.send(command('cmd-plan-get', 'plan.get', { ref }, { collaborationId }));
    const got = (await socket.until((frame) => frame['correlationId'] === 'cmd-plan-get')).at(-1)!;
    expect(got['kind']).toBe('ack');
    expect(
      ((got['payload'] as Record<string, unknown>)['plan'] as Record<string, unknown>)['ref']
    ).toMatchObject(ref);

    // A redrafted revision chains onto the expected ref.
    socket.send(
      command(
        'cmd-plan-draft-2',
        'plan.draft',
        { requestKey: 'plan-key-2', goal: 'ship the release, revised', expected: ref },
        { collaborationId }
      )
    );
    const revised = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-plan-draft-2')
    ).at(-1)!;
    const revisedPlan = (revised['payload'] as Record<string, unknown>)['plan'] as Record<
      string,
      unknown
    >;
    const revisedRef = revisedPlan['ref'] as Record<string, unknown>;
    expect(revisedRef['planRevision']).toBe(2);
    expect(revisedRef['planId']).toBe(ref['planId']);
    expect(revisedRef['digest']).not.toBe(ref['digest']);
    expect(revisedPlan['supersedes']).toMatchObject(ref);

    // plan.confirm binds exactly one run; the ack envelope carries the runId
    // the legacy client cross-checks against the receipt.
    socket.send(
      command('cmd-plan-confirm', 'plan.confirm', { ref: revisedRef }, { collaborationId })
    );
    const confirmed = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-plan-confirm')
    ).at(-1)!;
    expect(confirmed['kind']).toBe('ack');
    const receipt = confirmed['payload'] as Record<string, unknown>;
    expect(receipt).toMatchObject({
      accepted: true,
      created: true,
      collaborationId,
      mainThreadId: `${collaborationId}:main`
    });
    expect(receipt['ref']).toMatchObject(revisedRef);
    expect(String(receipt['runId'])).toBeTruthy();
    expect(confirmed['runId']).toBe(receipt['runId']);

    // Re-confirming the same ref returns the original run, never a second one.
    socket.send(
      command('cmd-plan-confirm-2', 'plan.confirm', { ref: revisedRef }, { collaborationId })
    );
    const reconfirmed = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-plan-confirm-2')
    ).at(-1)!;
    const reReceipt = reconfirmed['payload'] as Record<string, unknown>;
    expect(reReceipt['created']).toBe(false);
    expect(reReceipt['runId']).toBe(receipt['runId']);

    // A tampered digest never confirms.
    socket.send(
      command(
        'cmd-plan-confirm-forged',
        'plan.confirm',
        { ref: { ...revisedRef, digest: `sha256:${'f'.repeat(64)}` } },
        { collaborationId }
      )
    );
    const forged = (
      await socket.until((frame) => frame['correlationId'] === 'cmd-plan-confirm-forged')
    ).at(-1)!;
    expect(forged['kind']).toBe('error');
    expect((forged['payload'] as Record<string, unknown>)['code']).toBe('confirmation_invalid');
    socket.close();
  });

  it('refuses selected plan plugins unless a published Agent authorizes them', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    const plugins = {
      collaborationPluginIds: ['plugin-selected'],
      agentOverrides: [
        {
          agentId: 'agent-selected',
          addPluginIds: ['plugin-added'],
          excludePluginIds: ['plugin-excluded']
        }
      ]
    };
    socket.send(
      command(
        'selected-plan',
        'plan.draft',
        { requestKey: 'selected-plan', goal: 'Use selected plugins', plugins },
        { collaborationId }
      )
    );
    const drafted = (await socket.until((frame) => frame['correlationId'] === 'selected-plan')).at(
      -1
    )!;
    expect(drafted['kind']).toBe('error');
    expect(drafted['payload']).toMatchObject({ code: 'plan_draft_rejected' });
    expect(await stack.runStore.listRuns(SCOPE, { limit: 10 })).toEqual([]);
    expect(await stack.collab.listOuterRuns(collaborationId, 10)).toEqual([]);
    for (const [index, invalid] of [
      { plugins: { ...plugins, collaborationPluginIds: [42] } },
      { thinkingEffort: 'invented' }
    ].entries()) {
      const id = `invalid-plan-${index}`;
      socket.send(
        command(
          id,
          'plan.draft',
          { requestKey: id, goal: 'Invalid selection', ...invalid },
          { collaborationId }
        )
      );
      const rejected = (await socket.until((frame) => frame['correlationId'] === id)).at(-1)!;
      expect(rejected['kind']).toBe('error');
      expect(rejected['payload']).toMatchObject({ code: 'command_invalid' });
    }
    socket.close();
  });

  it('accepts the original Office selector only through a canonical published binding', async () => {
    const stack = await makeStack(undefined, false, {
      async resolve({ agentId, outerPrompt }) {
        const plugin = {
          pluginKey: 'keeco-office',
          capability: 'plugin.keeco-office',
          definitionRevisionDigest: `sha256:${'1'.repeat(64)}`,
          providerRevisionId: 'office-provider-v1',
          providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
          providerKind: 'platform' as const,
          providerProtocol: 'builtin' as const,
          sourceId: 'office-source',
          sourceRevisionId: 'office-source-v1',
          sourceRevisionDigest: `sha256:${'3'.repeat(64)}`,
          interfaceSchemaDigest: `sha256:${'4'.repeat(64)}`,
          policyDigest: `sha256:${'5'.repeat(64)}`,
          allowedOperations: ['create']
        };
        return {
          agentId,
          prompt: outerPrompt,
          tools: [plugin.capability],
          plugins: [plugin],
          pin: {
            installationId: 'office-agent-installation',
            installationVersion: 1,
            releaseId: 'office-agent-release',
            revisionId: 'office-agent-revision',
            revisionDigest: `sha256:${'6'.repeat(64)}`
          }
        };
      }
    });
    const collaborationId = await makeCollaboration(stack.collab);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'legacy-office-plan',
        'plan.draft',
        {
          requestKey: 'legacy-office-plan',
          goal: 'Create an Office document',
          agentIds: ['agent-office'],
          plugins: { collaborationPluginIds: ['keeco.office.office'], agentOverrides: [] }
        },
        { collaborationId }
      )
    );
    const drafted = (
      await socket.until((frame) => frame['correlationId'] === 'legacy-office-plan')
    ).at(-1)!;
    expect(drafted['kind']).toBe('ack');
    const plan = (drafted['payload'] as Record<string, unknown>)['plan'] as Record<string, unknown>;
    expect(plan['content']).toMatchObject({
      plugins: { collaborationPluginIds: ['keeco-office'], agentOverrides: [] },
      pluginCapabilities: [{ id: 'keeco-office' }]
    });
    socket.close();
  });

  it('compacts context with a real cycle id and lifecycle events', async () => {
    const stack = await makeStack(new EchoModelAdapter(), true);
    const collaborationId = await makeCollaboration(stack.collab);
    await stack.collab.postMessage({
      collaborationId,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'context worth compacting '.repeat(100)
    });
    await makeRun(stack.collab, collaborationId, 'p06-compact-1');

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command('cmd-sub', 'collaboration.subscribe', { afterSequence: 0 }, { collaborationId })
    );
    await socket.until((frame) => frame['correlationId'] === 'cmd-sub' && frame['kind'] === 'ack');

    socket.send(command('cmd-compact', 'context.compact', {}, { collaborationId }));
    // The ack rides the command chain while lifecycle frames arrive through
    // the subscription — collect until both have been seen, in any order.
    const seen: Record<string, unknown>[] = [];
    const ackFrames = await socket.until((frame) => {
      seen.push(frame);
      return frame['correlationId'] === 'cmd-compact' && frame['kind'] === 'ack';
    });
    const lifecycleSeen = [...seen, ...ackFrames];
    const completedFrames = lifecycleSeen.some(
      (frame) =>
        frame['type'] === 'lifecycle.event' &&
        (frame['payload'] as Record<string, unknown>)['stage'] === 'completed'
    )
      ? []
      : await socket.until((frame) => {
          seen.push(frame);
          return (
            frame['type'] === 'lifecycle.event' &&
            (frame['payload'] as Record<string, unknown>)['stage'] === 'completed'
          );
        });
    const frames = [...seen, ...completedFrames];
    const acked = frames.find(
      (frame) => frame['correlationId'] === 'cmd-compact' && frame['kind'] === 'ack'
    )!;
    expect(acked['kind']).toBe('ack');
    const ackPayload = acked['payload'] as Record<string, unknown>;
    expect(ackPayload).toMatchObject({
      accepted: true,
      collaborationId,
      memoryStatus: 'unavailable'
    });
    expect(String(ackPayload['cycleId'])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);

    const lifecycle = frames.filter((frame) => frame['type'] === 'lifecycle.event');
    const stages = lifecycle.map(
      (frame) => (frame['payload'] as Record<string, unknown>)['stage'] as string
    );
    expect(stages).toEqual(['started', 'completed']);
    for (const frame of lifecycle) {
      const payload = frame['payload'] as Record<string, unknown>;
      expect(payload['lifecycle']).toBe('context.compaction');
      expect(payload['cycleId']).toBe(ackPayload['cycleId']);
      expect(payload['trigger']).toBe('manual');
      const dropped = payload['dropped'] as Record<string, unknown>;
      expect(dropped['conversationTurns']).toBe(1);
      expect(dropped['observations']).toBe(0);
    }
    const started = lifecycle[0]!['payload'] as Record<string, unknown>;
    const completed = lifecycle[1]!['payload'] as Record<string, unknown>;
    expect((started['memory'] as Record<string, unknown>)['status']).toBe('pending');
    expect((completed['memory'] as Record<string, unknown>)['status']).toBe('unavailable');
    socket.close();
  });
});
