import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  PgRunStore,
  builtinTestCapabilities,
  type ModelClient,
  type RunStore
} from '@keeco/agent-runtime';
import {
  CollaborationService,
  InMemoryCollaborationStore,
  MAIN_THREAD_ID,
  PgCollaborationStore,
  innerIdempotencyKey,
  type CollaborationStore,
  type CollaborationObservations,
  type CollaborationResourceProjection,
  type PublishedAgentResolver
} from '@keeco/collaboration';

interface StackHandle {
  collab: CollaborationStore;
  runs: RunStore;
  pool?: Pool;
}

const BASE_MS = Date.parse('2026-09-17T00:00:00Z');
const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };

/** Model that blocks inside generate() until released — for cancel convergence. */
function makeDeferredModel(): { model: ModelClient; started: Promise<void>; release: () => void } {
  let notifyStarted!: () => void;
  let openGate!: () => void;
  const started = new Promise<void>((resolveStart) => {
    notifyStarted = resolveStart;
  });
  const gate = new Promise<void>((resolveGate) => {
    openGate = resolveGate;
  });
  const model: ModelClient = {
    id: 'deferred',
    async generate() {
      notifyStarted();
      await gate;
      return { content: 'deferred done', toolCalls: [] };
    }
  };
  return { model, started, release: openGate };
}

async function makeStack(
  handle: StackHandle,
  model: ModelClient,
  publishedAgents?: PublishedAgentResolver,
  observations?: CollaborationObservations,
  resourceProjection?: CollaborationResourceProjection
) {
  const clockMs = { value: BASE_MS };
  let idSeq = 0;
  const makeId = (prefix: string) => `${prefix}_${(idSeq++).toString(36).padStart(8, '0')}`;
  const runs = new AgentRunService({
    store: handle.runs,
    targets: [new LocalTrustedTarget(model, builtinTestCapabilities())],
    authority: 'local-test',
    scope: SCOPE,
    workerId: 'w1',
    leaseTtlMs: 60_000,
    now: () => new Date(clockMs.value),
    makeId
  });
  const collab = new CollaborationService({
    store: handle.collab,
    runs,
    runLedger: handle.runs,
    scope: SCOPE,
    now: () => new Date(clockMs.value),
    makeId,
    ...(publishedAgents ? { publishedAgents } : {}),
    ...(observations ? { observations } : {}),
    ...(resourceProjection ? { resourceProjection } : {})
  });
  return {
    runs,
    collab,
    advance: (delta: number) => {
      clockMs.value += delta;
    }
  };
}

const failingModel: ModelClient = {
  id: 'failing',
  async generate() {
    throw new Error('provider down');
  }
};

/** Model whose first `failFirst` calls throw, then succeed. */
function makeFailingThenOkModel(failFirst: number): ModelClient {
  let calls = 0;
  return {
    id: 'fail-then-ok',
    async generate() {
      if (calls++ < failFirst) throw new Error('provider down');
      return { content: 'recovered', toolCalls: [] };
    }
  };
}

/** Deferred model that flags the first call as failed and gates the rest. */
function makeFirstFailsThenGateModel(): { model: ModelClient; release: () => void } {
  let calls = 0;
  let openGate!: () => void;
  const gate = new Promise<void>((resolveGate) => {
    openGate = resolveGate;
  });
  const model: ModelClient = {
    id: 'fail-then-gate',
    async generate() {
      if (calls++ === 0) throw new Error('branch zero dies');
      await gate;
      return { content: 'late ok', toolCalls: [] };
    }
  };
  return { model, release: openGate };
}

async function makeCollaboration(collab: CollaborationService) {
  return collab.createCollaboration({
    kind: 'group',
    purpose: 'general',
    title: 'contract suite',
    ownerId: 'user-1'
  });
}

const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

/** Polls until the predicate holds; fails the test on timeout. */
async function waitUntil(label: string, predicate: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(20);
  }
}

/** Async-predicate variant of waitUntil, for polling store reads. */
async function waitFor(label: string, predicate: () => Promise<boolean>, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(20);
  }
}

/**
 * Collaboration coordination contract: outer lifecycle around the inner
 * agent-runtime authority, identical for the in-memory and PostgreSQL stores.
 */
function collabContract(
  name: string,
  make: () => Promise<StackHandle>,
  cleanup?: () => Promise<void>
) {
  describe(`${name} collaboration contract`, () => {
    beforeEach(async () => {
      await cleanup?.();
    });

    it('creates a collaboration with owner, events and keyset listing', async () => {
      const handle = await make();
      const { collab, advance } = await makeStack(handle, new EchoModelAdapter());
      const created = await makeCollaboration(collab);
      advance(10);
      const second = await collab.createCollaboration({
        kind: 'task',
        purpose: 'automation',
        title: 'second',
        ownerId: 'user-2'
      });

      expect(created.id).toBeTruthy();
      const participants = await collab.listParticipants(created.id);
      expect(participants).toHaveLength(1);
      expect(participants[0]).toMatchObject({
        principalType: 'human',
        principalId: 'user-1',
        role: 'owner',
        status: 'active'
      });

      const page = await collab.listEvents(created.id, 0, 10);
      expect(page.events.map((event) => event.type)).toEqual([
        'collaboration.created',
        'participant.added'
      ]);
      expect(page.head).toBe(2);
      expect(page.cursor).toBe(2);

      const listed = await collab.listCollaborations({ limit: 10 });
      expect(listed.map((record) => record.id)).toEqual([created.id, second.id]);
      const afterFirst = await collab.listCollaborations({
        limit: 10,
        afterCreatedAt: listed[0]!.createdAt,
        afterId: listed[0]!.id
      });
      expect(afterFirst.map((record) => record.id)).toEqual([second.id]);
    });

    it('applies participant admission rules with invite notices', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);

      // Human invitation lands as invited + system notice on the main thread.
      const invited = await collab.addParticipant({
        collaborationId: collaboration.id,
        principalType: 'agent',
        principalId: 'agent-7',
        role: 'contributor',
        participantScope: 'task',
        actorType: 'human',
        actorId: 'user-1'
      });
      expect(invited.outcome).toBe('added');
      if (invited.outcome === 'added') expect(invited.participant.status).toBe('invited');
      const messages = await collab.listMessages(collaboration.id, { limit: 10 });
      expect(messages.some((message) => message.type === 'system_notice')).toBe(true);

      // Re-adding the same principal is a duplicate, not a second seat.
      const again = await collab.addParticipant({
        collaborationId: collaboration.id,
        principalType: 'agent',
        principalId: 'agent-7',
        role: 'contributor',
        participantScope: 'task',
        actorType: 'human',
        actorId: 'user-1'
      });
      expect(again.outcome).toBe('duplicate');

      // Agent-side admission restrictions from the baseline.
      const agentAdds = await collab.addParticipant({
        collaborationId: collaboration.id,
        principalType: 'human',
        principalId: 'user-9',
        role: 'contributor',
        participantScope: 'task',
        actorType: 'agent',
        actorId: 'agent-7'
      });
      expect(agentAdds).toMatchObject({ outcome: 'rejected', reason: 'agent-can-only-add-agent' });
      const proper = await collab.addParticipant({
        collaborationId: collaboration.id,
        principalType: 'agent',
        principalId: 'agent-8',
        role: 'contributor',
        participantScope: 'task',
        actorType: 'agent',
        actorId: 'agent-7',
        reason: 'parallel executor'
      });
      expect(proper.outcome).toBe('added');
      if (proper.outcome === 'added') expect(proper.participant.status).toBe('active');
    });

    it('sequences messages per thread with withdrawal and cursor paging', async () => {
      const handle = await make();
      const { collab, advance } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);

      for (const text of ['first', 'second', 'third']) {
        const posted = await collab.postMessage({
          collaborationId: collaboration.id,
          type: 'text',
          authorType: 'human',
          authorId: 'user-1',
          content: text
        });
        expect(posted.outcome).toBe('posted');
        advance(5);
      }
      const sideThread = await collab.postMessage({
        collaborationId: collaboration.id,
        threadId: 'thread-b',
        type: 'question',
        authorType: 'agent',
        authorId: 'agent-7',
        content: 'side thread starts at one'
      });
      expect(sideThread.outcome).toBe('posted');
      if (sideThread.outcome === 'posted') expect(sideThread.message.seq).toBe(1);

      const main = await collab.listMessages(collaboration.id, { limit: 10 });
      const mainThread = main.filter((message) => message.threadId === MAIN_THREAD_ID);
      expect(mainThread.map((message) => message.seq)).toEqual([1, 2, 3]);

      const afterSeq = await collab.listMessages(collaboration.id, { limit: 10, afterSeq: 1 });
      expect(afterSeq.filter((m) => m.threadId === MAIN_THREAD_ID).map((m) => m.content)).toEqual([
        'second',
        'third'
      ]);

      const withdrawn = await collab.withdrawMessage(collaboration.id, mainThread[0]!.id);
      expect(withdrawn?.withdrawnAt).toBeTruthy();
      const empty = await collab.postMessage({
        collaborationId: collaboration.id,
        type: 'text',
        authorType: 'human',
        authorId: 'user-1',
        content: ''
      });
      expect(empty).toMatchObject({ outcome: 'rejected', reason: 'invalid-content' });
    });

    it('tails the event log from a cursor via subscribeEvents', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const head = (await collab.listEvents(collaboration.id, 0, 1)).head;

      const delivered: number[] = [];
      const unsubscribe = collab.subscribeEvents(collaboration.id, head, (events) => {
        delivered.push(...events.map((event) => event.seq));
      });
      const posted = await collab.postMessage({
        collaborationId: collaboration.id,
        type: 'text',
        authorType: 'human',
        authorId: 'user-1',
        content: 'streamed'
      });
      expect(posted.outcome).toBe('posted');
      // Memory delivers on the appending microtask; PostgreSQL on its poll.
      await waitUntil('the appended event', () => delivered.length > 0);
      expect(delivered).toEqual([head + 1]);

      unsubscribe();
      await collab.postMessage({
        collaborationId: collaboration.id,
        type: 'text',
        authorType: 'human',
        authorId: 'user-1',
        content: 'after unsubscribe'
      });
      await sleep(120);
      expect(delivered).toEqual([head + 1]);
    });

    it('guards outer run writes: version CAS, illegal transitions, rebirth', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'guard-0001',
        prompt: 'echo me'
      });
      expect(submitted.outcome).toBe('created');
      if (submitted.outcome !== 'created') return;
      const run = submitted.run;

      const stale = await handle.collab.updateOuterRun(
        run.id,
        run.version - 1,
        { prompt: 'stale write' },
        new Date()
      );
      expect(stale).toBeNull();

      await expect(
        handle.collab.updateOuterRun(run.id, run.version, { status: 'planning' }, new Date())
      ).rejects.toThrow('Illegal outer run transition');

      const failed = await handle.collab.updateOuterRun(
        run.id,
        run.version,
        { status: 'failed', failure: { code: 'internal_error', message: 'setup' } },
        new Date()
      );
      expect(failed?.status).toBe('failed');

      // Terminal runs reject status-less mutations…
      await expect(
        handle.collab.updateOuterRun(run.id, failed!.version, { prompt: 'no status' }, new Date())
      ).rejects.toThrow('terminal');
      // …but the retry rebirth edge reopens them.
      const reborn = await handle.collab.updateOuterRun(
        run.id,
        failed!.version,
        { status: 'received', failure: null },
        new Date()
      );
      expect(reborn?.status).toBe('received');
      expect(reborn?.failure).toBeNull();
    });

    it('filters outer runs before limiting and returns the latest run within each collaboration', async () => {
      const handle = await make();
      const { collab, advance } = await makeStack(handle, new EchoModelAdapter());
      const first = await makeCollaboration(collab);
      const second = await makeCollaboration(collab);
      const one = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'first-run',
        prompt: 'first'
      });
      advance(1);
      const two = await collab.submitRun({
        collaborationId: second.id,
        requestKey: 'second-run',
        prompt: 'second'
      });
      advance(1);
      const three = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'third-run',
        prompt: 'third'
      });
      if (one.outcome !== 'created' || two.outcome !== 'created' || three.outcome !== 'created')
        throw new Error('Expected runs');
      expect((await collab.listOuterRuns(first.id, 1)).map((run) => run.id)).toEqual([
        three.run.id
      ]);
      expect((await collab.listOuterRuns(second.id, 1)).map((run) => run.id)).toEqual([two.run.id]);
      expect((await collab.listOuterRuns(first.id, 10)).map((run) => run.id)).toEqual([
        three.run.id,
        one.run.id
      ]);
      // Background recovery retains the store's oldest-first ordering.
      expect((await handle.collab.listOuterRuns({ limit: 1 })).map((run) => run.id)).toEqual([
        one.run.id
      ]);
    });

    it('converges execution even when the activity projection cannot be written', async () => {
      const handle = await make();
      const observations: CollaborationObservations = {
        refresh: vi.fn().mockRejectedValue(new Error('projection unavailable')),
        usage: async () => null,
        activities: async () => null,
        runView: async () => {
          throw new Error('projection unavailable');
        }
      };
      const { collab, runs } = await makeStack(
        handle,
        new EchoModelAdapter(),
        undefined,
        observations
      );
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'projection-failure',
        prompt: 'Execute despite unavailable read projection'
      });
      if (submitted.outcome !== 'created') throw new Error('Expected a new run');
      await runs.dispatchAll();
      expect((await collab.reconcile(submitted.run.id))?.status).toBe('succeeded');
      expect(observations.refresh).toHaveBeenCalledWith(submitted.run.id);
      await expect(collab.runObservations(submitted.run.id)).rejects.toThrow(
        'projection unavailable'
      );
      expect((await collab.reconcile(submitted.run.id))?.status).toBe('succeeded');
    });

    it('repairs terminal resources independently of execution convergence and pending runs', async () => {
      const handle = await make();
      const resourceProjection: CollaborationResourceProjection = {
        refresh: vi.fn(async (runId: string) => {
          expect((await handle.collab.getOuterRun(runId))?.status).toBe('succeeded');
          throw new Error('catalog unavailable');
        }),
        drain: vi
          .fn()
          .mockRejectedValueOnce(new Error('queue unavailable'))
          .mockResolvedValue(undefined),
        reconcile: vi.fn()
      };
      const { collab, runs } = await makeStack(
        handle,
        new EchoModelAdapter(),
        undefined,
        undefined,
        resourceProjection
      );
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'resource-repair',
        prompt: 'Keep the execution outcome when catalog writes fail'
      });
      if (submitted.outcome !== 'created') throw new Error('Expected a new run');
      await runs.dispatchAll();
      await expect(collab.reconcileAll()).resolves.toBe(1);
      expect(resourceProjection.refresh).toHaveBeenCalledWith(submitted.run.id);
      expect((await handle.collab.getOuterRun(submitted.run.id))?.status).toBe('succeeded');
      // No active outer Run remains, but durable repair still gets another pass.
      await expect(collab.reconcileAll()).resolves.toBe(0);
      expect(resourceProjection.drain).toHaveBeenCalledTimes(2);
      expect(resourceProjection.refresh).toHaveBeenCalledTimes(1);
    });

    it('completes the full submit → dispatch → reconcile loop', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'loop-run-0001',
        prompt: 'hello collaboration'
      });
      expect(submitted.outcome).toBe('created');
      if (submitted.outcome !== 'created') return;
      expect(submitted.run.status).toBe('running');
      expect(submitted.run.attemptCount).toBe(1);
      expect(submitted.run.innerRunId).toBeTruthy();

      expect(await runs.dispatchAll()).toBe(1);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');

      const page = await collab.listEvents(collaboration.id, 0, 20);
      expect(page.events.map((event) => event.type)).toEqual([
        'collaboration.created',
        'participant.added',
        'run.received',
        'run.planning',
        'run.queued',
        'run.started',
        'run.succeeded'
      ]);
      const listed = await collab.listOuterRuns(collaboration.id, 10);
      expect(listed).toHaveLength(1);
      expect(listed[0]!.id).toBe(submitted.run.id);
    });

    it('makes submitRun idempotent by request key and semantic digest', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const first = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'idem-0001',
        prompt: 'same words'
      });
      const replay = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'idem-0001',
        prompt: 'same words'
      });
      expect(replay.outcome).toBe('duplicate');
      if (first.outcome === 'created' && replay.outcome === 'duplicate')
        expect(replay.run.id).toBe(first.run.id);

      const conflict = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'idem-0001',
        prompt: 'different words'
      });
      expect(conflict.outcome).toBe('conflict');
    });

    it('scopes request keys to a collaboration and treats agent-set changes as conflict', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const first = await makeCollaboration(collab);
      const second = await collab.createCollaboration({
        kind: 'task',
        purpose: 'general',
        title: 'other room',
        ownerId: 'user-1'
      });
      const alpha = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'shared-key-01',
        prompt: 'same words',
        agents: ['planner', 'coder']
      });
      expect(alpha.outcome).toBe('created');

      const otherRoom = await collab.submitRun({
        collaborationId: second.id,
        requestKey: 'shared-key-01',
        prompt: 'same words',
        agents: ['planner', 'coder']
      });
      expect(otherRoom.outcome).toBe('created');
      if (alpha.outcome === 'created' && otherRoom.outcome === 'created')
        expect(otherRoom.run.id).not.toBe(alpha.run.id);

      const swapped = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'shared-key-01',
        prompt: 'same words',
        agents: ['coder', 'planner']
      });
      expect(swapped.outcome).toBe('duplicate');

      const changed = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'shared-key-01',
        prompt: 'same words',
        agents: ['planner', 'reviewer']
      });
      expect(changed.outcome).toBe('conflict');

      const missing = await collab.submitRun({
        collaborationId: first.id,
        requestKey: 'missing-agent-01',
        prompt: 'needs a published agent',
        agents: ['planner', 'ghost']
      });
      // Default stand-in accepts any id; a rejecting resolver is the P12 fixture.
      expect(missing.outcome).toBe('created');
    });

    it('refuses unpublished agent ids when a published-agent resolver is provided', async () => {
      const handle = await make();
      const resolver: PublishedAgentResolver = {
        async resolve(input) {
          if (input.agentId === 'ghost') return null;
          return { agentId: input.agentId, prompt: input.outerPrompt, tools: [] };
        }
      };
      const { collab } = await makeStack(handle, new EchoModelAdapter(), resolver);
      const collaboration = await makeCollaboration(collab);
      const rejected = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'missing-agent-02',
        prompt: 'needs a published agent',
        agents: ['planner', 'ghost']
      });
      expect(rejected).toEqual({ outcome: 'rejected-agents' });
    });

    it('rejects invalid agent lists and askInput on multi-branch runs', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const empty = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'agents-one-001',
        prompt: 'empty selection',
        agents: []
      });
      expect(empty.outcome).toBe('rejected-agents');
      const duplicates = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'agents-dup-001',
        prompt: 'duplicate agents',
        agents: ['agent-a', 'agent-a']
      });
      expect(duplicates.outcome).toBe('rejected-agents');

      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'agents-okay-001',
        prompt: 'valid fan-out',
        agents: ['agent-a', 'agent-b']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const asked = await collab.askInput(submitted.run.id, 'which one?');
      expect(asked).toMatchObject({ outcome: 'rejected', reason: 'multi-branch-unsupported' });
    });

    it('fans out multi-agent submissions and joins on all-branch success', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'multi-00001',
        prompt: 'parallel answer',
        agents: ['agent-a', 'agent-b', 'agent-c']
      });
      expect(submitted.outcome).toBe('created');
      if (submitted.outcome !== 'created') return;
      expect(submitted.run.status).toBe('running');
      expect(submitted.run.branches?.map((branch) => branch.agentId)).toEqual([
        'agent-a',
        'agent-b',
        'agent-c'
      ]);
      const innerIds = submitted.run.branches!.map((branch) => branch.innerRunId);
      expect(new Set(innerIds).size).toBe(3);

      expect(await runs.dispatchAll()).toBe(3);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');
      expect(converged?.branches?.every((branch) => branch.status === 'succeeded')).toBe(true);

      const page = await collab.listEvents(collaboration.id, 0, 40);
      const types = page.events.map((event) => event.type);
      expect(types).toContain('run.branch_succeeded');
      expect(types).toContain('run.succeeded');
      const queued = page.events.find((event) => event.type === 'run.queued')!;
      expect((queued.payload['branches'] as unknown[]).length).toBe(3);
      const started = page.events.find((event) => event.type === 'run.started')!;
      expect(started.payload['agents']).toEqual(['agent-a', 'agent-b', 'agent-c']);
    });

    it('fails the outer run and cancels active siblings when one branch fails', async () => {
      const handle = await make();
      const gate = makeFirstFailsThenGateModel();
      const { collab, runs } = await makeStack(handle, gate.model);
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'multi-fail-01',
        prompt: 'one branch dies',
        agents: ['agent-a', 'agent-b', 'agent-c']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const [failedInner, ...siblingInners] = submitted.run.branches!.map(
        (branch) => branch.innerRunId!
      );

      // Branch 0 dispatches first and fails; branches 1–2 block in generate.
      const dispatching = runs.dispatchAll();
      await waitFor(
        'the failing branch to settle',
        async () => (await handle.runs.getRun(failedInner!))?.status === 'failed'
      );

      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('failed');
      expect(converged?.failure?.code).toBe('model_unavailable');
      expect(converged?.branches?.find((branch) => branch.agentId === 'agent-a')?.status).toBe(
        'failed'
      );

      // The still-active siblings were cancelled, not left running.
      gate.release();
      await dispatching;
      for (const sibling of siblingInners) {
        expect((await handle.runs.getRun(sibling))?.status).toBe('canceled');
      }
    });

    it('cancels a multi-branch run and every pending branch inner immediately', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'multi-cancel-1',
        prompt: 'never dispatched',
        agents: ['agent-a', 'agent-b']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      const cancelled = await collab.command(submitted.run.id, 'cancel');
      expect(cancelled.outcome).toBe('accepted');
      expect(cancelled.outcome === 'accepted' && cancelled.run.status).toBe('cancelled');
      for (const branch of submitted.run.branches!) {
        expect((await handle.runs.getRun(branch.innerRunId!))?.status).toBe('canceled');
      }
    });

    it('converges multi-branch cancellation while one branch is in flight', async () => {
      const handle = await make();
      const gate = makeDeferredModel();
      const { collab, runs } = await makeStack(handle, gate.model);
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'multi-cancel-2',
        prompt: 'slow parallel',
        agents: ['agent-a', 'agent-b', 'agent-c']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      // dispatchAll drains sequentially, so branch 0 is mid-generation while
      // branches 1–2 are still pending — cancel must sweep both shapes.
      const dispatching = runs.dispatchAll();
      await gate.started;
      const cancelling = await collab.command(submitted.run.id, 'cancel');
      expect(cancelling.outcome).toBe('accepted');
      expect(cancelling.outcome === 'accepted' && cancelling.run.status).toBe('cancelling');

      gate.release();
      await dispatching;
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('cancelled');
      expect(converged?.branches?.every((branch) => branch.status === 'cancelled')).toBe(true);
      const page = await collab.listEvents(collaboration.id, 0, 40);
      const types = page.events.map((event) => event.type);
      expect(types).toContain('run.branch_cancelled');
      expect(types).toContain('run.cancelled');
    });

    it('retries a failed multi-branch run onto fresh branch inners', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, makeFailingThenOkModel(3));
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'multi-retry-1',
        prompt: 'flaky provider',
        agents: ['agent-a', 'agent-b', 'agent-c']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const firstInners = submitted.run.branches!.map((branch) => branch.innerRunId);

      expect(await runs.dispatchAll()).toBe(3);
      const failed = await collab.reconcile(submitted.run.id);
      expect(failed?.status).toBe('failed');

      const retried = await collab.command(submitted.run.id, 'retry');
      expect(retried.outcome).toBe('accepted');
      const retriedRun = retried.outcome === 'accepted' ? retried.run : undefined;
      expect(retriedRun?.attemptCount).toBe(2);
      const secondInners = retriedRun?.branches?.map((branch) => branch.innerRunId) ?? [];
      expect(new Set([...firstInners, ...secondInners]).size).toBe(6);

      expect(await runs.dispatchAll()).toBe(3);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');
    });

    it('recovers a crashed multi-branch run through reconcile', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      // Crash between createOuterRun and the fan-out: branches declared but no
      // inner runs submitted yet; reconcile restarts the attempt.
      const stuck = await handle.collab.createOuterRun({
        runId: 'crun_crash_multi1',
        collaborationId: collaboration.id,
        scope: SCOPE,
        requestKey: 'crash-multi-01',
        requestDigest: 'deadbeef',
        maxAttempts: 2,
        prompt: 'recovered fan-out',
        branches: [
          { agentId: 'agent-a', innerRunId: null, status: 'queued' },
          { agentId: 'agent-b', innerRunId: null, status: 'queued' }
        ],
        now: new Date(BASE_MS)
      });
      expect(stuck.outcome).toBe('created');
      const restarted = await collab.reconcile('crun_crash_multi1');
      expect(restarted?.status).toBe('running');
      expect(restarted?.branches?.every((branch) => branch.innerRunId !== null)).toBe(true);

      expect(await runs.dispatchAll()).toBe(2);
      const converged = await collab.reconcile('crun_crash_multi1');
      expect(converged?.status).toBe('succeeded');
    });

    it('resumes a mid-fan-out crash without duplicating the already-submitted branch', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const requestKey = 'crash-mid-01';
      const stuck = await handle.collab.createOuterRun({
        runId: 'crun_crash_midfan',
        collaborationId: collaboration.id,
        scope: SCOPE,
        requestKey,
        requestDigest: 'deadbeef',
        maxAttempts: 2,
        prompt: 'half submitted',
        branches: [
          {
            agentId: 'agent-a',
            innerRunId: null,
            status: 'queued',
            prompt: 'half submitted',
            tools: []
          },
          {
            agentId: 'agent-b',
            innerRunId: null,
            status: 'queued',
            prompt: 'half submitted',
            tools: []
          }
        ],
        now: new Date(BASE_MS)
      });
      expect(stuck.outcome).toBe('created');
      const planned = await handle.collab.updateOuterRun(
        'crun_crash_midfan',
        0,
        { status: 'planning' },
        new Date(BASE_MS)
      );
      expect(planned?.status).toBe('planning');
      const first = await runs.submit({
        idempotencyKey: innerIdempotencyKey(collaboration.id, requestKey, 1, 0),
        prompt: 'half submitted',
        tools: []
      });
      if (first.outcome !== 'created' && first.outcome !== 'duplicate')
        throw new Error('expected inner created');
      await handle.collab.updateOuterRun(
        'crun_crash_midfan',
        planned!.version,
        {
          branches: [
            {
              agentId: 'agent-a',
              innerRunId: first.run.id,
              status: 'queued',
              prompt: 'half submitted',
              tools: []
            },
            {
              agentId: 'agent-b',
              innerRunId: null,
              status: 'queued',
              prompt: 'half submitted',
              tools: []
            }
          ]
        },
        new Date(BASE_MS)
      );

      const restarted = new CollaborationService({
        store: handle.collab,
        runs,
        runLedger: handle.runs,
        scope: SCOPE,
        now: () => new Date(BASE_MS)
      });
      const recovered = await restarted.reconcile('crun_crash_midfan');
      expect(recovered?.status).toBe('running');
      expect(recovered?.branches?.[0]?.innerRunId).toBe(first.run.id);
      expect(recovered?.branches?.[1]?.innerRunId).toBeTruthy();
      expect(recovered?.branches?.[1]?.innerRunId).not.toBe(first.run.id);

      expect(await runs.dispatchAll()).toBe(2);
      const converged = await restarted.reconcile('crun_crash_midfan');
      expect(converged?.status).toBe('succeeded');
      expect(converged?.branches?.map((branch) => branch.innerRunId)).toEqual(
        recovered?.branches?.map((branch) => branch.innerRunId)
      );
    });

    it('binds published agent configs, joins distinct outputs, and records partial success', async () => {
      const handle = await make();
      const model: ModelClient = {
        id: 'prompt-sensitive',
        async generate(request) {
          const user = request.transcript.find((entry) => entry.role === 'user');
          const prompt = user?.content ?? '';
          if (prompt.includes('FAIL')) throw new Error('reviewer rejected');
          return { content: `echo: ${prompt}`, toolCalls: [] };
        }
      };
      const resolver: PublishedAgentResolver = {
        async resolve(input) {
          if (input.agentId === 'reviewer')
            return { agentId: input.agentId, prompt: 'FAIL the draft', tools: [] };
          return {
            agentId: input.agentId,
            prompt: `${input.agentId} writes a plan`,
            tools: input.agentId === 'planner' ? ['test.echo'] : []
          };
        }
      };
      const { collab, runs } = await makeStack(handle, model, resolver);
      const collaboration = await makeCollaboration(collab);
      const partial = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'join-partial-01',
        prompt: 'outer prompt must not be copied onto every branch',
        agents: ['planner', 'reviewer']
      });
      if (partial.outcome !== 'created') throw new Error('expected created');
      expect(partial.run.branches?.map((branch) => branch.prompt)).toEqual([
        'planner writes a plan',
        'FAIL the draft'
      ]);
      expect(partial.run.branches?.[0]?.tools).toEqual(['test.echo']);
      expect(await runs.dispatchAll()).toBe(2);
      const settled = await collab.reconcile(partial.run.id);
      expect(settled?.status).toBe('partial');
      expect(settled?.branches?.find((branch) => branch.agentId === 'planner')?.status).toBe(
        'succeeded'
      );
      expect(settled?.branches?.find((branch) => branch.agentId === 'planner')?.output).toContain(
        'planner writes a plan'
      );
      const page = await collab.listEvents(collaboration.id, 0, 40);
      const partialEvent = page.events.find((event) => event.type === 'run.partial');
      expect(partialEvent?.payload['join']).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ agentId: 'planner', status: 'succeeded' }),
          expect.objectContaining({ agentId: 'reviewer', status: 'failed' })
        ])
      );

      const full = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'join-full-0001',
        prompt: 'unused outer',
        agents: ['planner', 'coder']
      });
      if (full.outcome !== 'created') throw new Error('expected created');
      expect(await runs.dispatchAll()).toBe(2);
      const joined = await collab.reconcile(full.run.id);
      expect(joined?.status).toBe('succeeded');
      const success = (await collab.listEvents(collaboration.id, 0, 80)).events.find(
        (event) => event.type === 'run.succeeded' && event.payload['runId'] === full.run.id
      );
      expect(success?.payload['join']).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ agentId: 'planner', output: 'echo: planner writes a plan' }),
          expect.objectContaining({ agentId: 'coder', output: 'echo: coder writes a plan' })
        ])
      );
    });

    it('lets concurrent reconcile lose the CAS and still converge', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'cas-race-0001',
        prompt: 'race me',
        agents: ['agent-a', 'agent-b']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      expect(await runs.dispatchAll()).toBe(2);
      const [left, right] = await Promise.all([
        collab.reconcile(submitted.run.id),
        collab.reconcile(submitted.run.id)
      ]);
      expect(left?.status).toBe('succeeded');
      expect(right?.status).toBe('succeeded');
    });

    it('cancels immediately when the inner run has not started work', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'cancel-fast-1',
        prompt: 'never dispatched'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      const cancelled = await collab.command(submitted.run.id, 'cancel');
      expect(cancelled.outcome).toBe('accepted');
      expect(cancelled.outcome === 'accepted' && cancelled.run.status).toBe('cancelled');
      const inner = await handle.runs.getRun(submitted.run.innerRunId!);
      expect(inner?.status).toBe('canceled');

      // Terminal now: every further command is refused.
      const after = await collab.command(submitted.run.id, 'cancel');
      expect(after).toMatchObject({ outcome: 'rejected', reason: 'run-terminal' });
    });

    it('converges cancellation while the inner attempt is in flight', async () => {
      const handle = await make();
      const gate = makeDeferredModel();
      const { collab, runs } = await makeStack(handle, gate.model);
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'cancel-slow-1',
        prompt: 'slow model'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      const dispatching = runs.dispatchAll();
      await gate.started;
      const cancelling = await collab.command(submitted.run.id, 'cancel');
      expect(cancelling.outcome).toBe('accepted');
      const cancellingRun = cancelling.outcome === 'accepted' ? cancelling.run : undefined;
      expect(cancellingRun?.status).toBe('cancelling');

      // Interrupt is refused while cancellation owns the run.
      const clash = await collab.command(submitted.run.id, 'interrupt');
      expect(clash).toMatchObject({ outcome: 'rejected', reason: 'already-cancelling' });

      gate.release();
      await dispatching;
      const inner = await handle.runs.getRun(submitted.run.innerRunId!);
      expect(inner?.status).toBe('canceled');

      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('cancelled');
      const page = await collab.listEvents(collaboration.id, 0, 20);
      const types = page.events.map((event) => event.type);
      expect(types).toContain('run.cancel_requested');
      expect(types).toContain('run.cancelled');
    });

    it('interrupts and resumes onto a fresh attempt', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'interrupt-001',
        prompt: 'stop me'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const firstInner = submitted.run.innerRunId!;

      const interrupted = await collab.command(submitted.run.id, 'interrupt');
      expect(interrupted.outcome).toBe('accepted');
      const interruptedRun = interrupted.outcome === 'accepted' ? interrupted.run : undefined;
      expect(interruptedRun?.status).toBe('interrupted');
      const inner = await handle.runs.getRun(firstInner);
      expect(inner?.status).toBe('canceled');

      const resumed = await collab.command(submitted.run.id, 'resume');
      expect(resumed.outcome).toBe('accepted');
      const resumedRun = resumed.outcome === 'accepted' ? resumed.run : undefined;
      expect(resumedRun?.status).toBe('running');
      expect(resumedRun?.attemptCount).toBe(2);
      expect(resumedRun?.continuationRunId).toBe(firstInner);
      expect(resumedRun?.innerRunId).not.toBe(firstInner);

      expect(await runs.dispatchAll()).toBe(1);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');
    });

    it('retries a retryable failure and refuses beyond the attempt budget', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, failingModel);
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'retry-00001',
        prompt: 'will fail'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      expect(await runs.dispatchAll()).toBeGreaterThan(0);
      const failed = await collab.reconcile(submitted.run.id);
      expect(failed?.status).toBe('failed');
      // A throwing provider maps to the retryable model_unavailable class.
      expect(failed?.failure?.code).toBe('model_unavailable');

      const retried = await collab.command(submitted.run.id, 'retry');
      expect(retried.outcome).toBe('accepted');
      const retriedRun = retried.outcome === 'accepted' ? retried.run : undefined;
      expect(retriedRun?.failure).toBeNull();
      expect(retriedRun?.attemptCount).toBe(2);

      expect(await runs.dispatchAll()).toBeGreaterThan(0);
      const failedAgain = await collab.reconcile(submitted.run.id);
      expect(failedAgain?.status).toBe('failed');
      const exhausted = await collab.command(submitted.run.id, 'retry');
      expect(exhausted).toMatchObject({ outcome: 'rejected', reason: 'attempts-exhausted' });
    });

    it('refuses to retry a non-retryable failure class', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'noretry-0001',
        prompt: 'budgeted'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      // Settle a non-retryable failure directly in the store (the runtime has
      // no budget path yet); the service guard under test is the refusal.
      const failed = await handle.collab.updateOuterRun(
        submitted.run.id,
        submitted.run.version,
        {
          status: 'failed',
          failure: { code: 'budget_exhausted', message: 'budget spent' }
        },
        new Date()
      );
      expect(failed?.status).toBe('failed');
      const refused = await collab.command(submitted.run.id, 'retry');
      expect(refused).toMatchObject({ outcome: 'rejected', reason: 'failure-not-retryable' });
    });

    it('runs the waiting-input protocol with prompt continuation', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'input-00001',
        prompt: 'need details'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      const asked = await collab.askInput(submitted.run.id, 'which database?');
      expect(asked.outcome).toBe('accepted');
      const askedRun = asked.outcome === 'accepted' ? asked.run : undefined;
      expect(askedRun?.status).toBe('waiting_input');
      expect(askedRun?.waiting?.question).toBe('which database?');

      const notWaiting = await collab.submitInput(submitted.run.id, {
        authorId: 'user-1',
        answer: 'too early'
      });
      // The run IS waiting now, so this submit succeeds; use a second submit to
      // prove the not-waiting refusal instead.
      expect(notWaiting.outcome).toBe('accepted');
      const second = await collab.submitInput(submitted.run.id, {
        authorId: 'user-1',
        answer: 'ignored'
      });
      expect(second).toMatchObject({ outcome: 'rejected', reason: 'not-waiting-input' });

      const answerRun = notWaiting.outcome === 'accepted' ? notWaiting.run : undefined;
      expect(answerRun?.status).toBe('running');
      expect(answerRun?.attemptCount).toBe(2);
      expect(answerRun?.prompt).toContain('[User input]');
      expect(answerRun?.prompt).toContain('too early');

      const messages = await collab.listMessages(collaboration.id, { limit: 10 });
      expect(
        messages.some((message) => message.content === 'too early' && message.authorId === 'user-1')
      ).toBe(true);

      expect(await runs.dispatchAll()).toBe(1);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');
    });

    it('keeps waiting_input across reconcile and ignores a cancelled inner', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'input-hold-01',
        prompt: 'need details'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const asked = await collab.askInput(submitted.run.id, 'which database?');
      expect(asked.outcome).toBe('accepted');
      const held = await collab.reconcile(submitted.run.id);
      expect(held?.status).toBe('waiting_input');
      expect(held?.waiting?.question).toBe('which database?');
      expect((await handle.runs.getRun(submitted.run.innerRunId!))?.status).toBe('canceled');
    });

    it('pauses for approval and either continues or cancels', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'approve-0001',
        prompt: 'needs a human gate'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const asked = await collab.askApproval(submitted.run.id, 'ship this?');
      expect(asked.outcome).toBe('accepted');
      expect(asked.outcome === 'accepted' && asked.run.status).toBe('waiting_input');
      expect(asked.outcome === 'accepted' && asked.run.waiting?.kind).toBe('approval');
      const stillWaiting = await collab.reconcile(submitted.run.id);
      expect(stillWaiting?.status).toBe('waiting_input');
      expect(stillWaiting?.waiting?.kind).toBe('approval');
      const inputWhileApproving = await collab.submitInput(submitted.run.id, {
        authorId: 'user-1',
        answer: 'not an approval'
      });
      expect(inputWhileApproving).toMatchObject({
        outcome: 'rejected',
        reason: 'waiting-approval'
      });

      const granted = await collab.decideApproval(submitted.run.id, {
        authorId: 'user-1',
        approved: true
      });
      expect(granted.outcome).toBe('accepted');
      expect(granted.outcome === 'accepted' && granted.run.status).toBe('running');
      expect(granted.outcome === 'accepted' && granted.run.attemptCount).toBe(2);
      expect(await runs.dispatchAll()).toBe(1);
      const done = await collab.reconcile(submitted.run.id);
      expect(done?.status).toBe('succeeded');

      const other = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'approve-0002',
        prompt: 'reject me'
      });
      if (other.outcome !== 'created') throw new Error('expected created');
      await collab.askApproval(other.run.id, 'ship this?');
      const rejected = await collab.decideApproval(other.run.id, {
        authorId: 'user-1',
        approved: false
      });
      expect(rejected.outcome === 'accepted' && rejected.run.status).toBe('cancelled');
    });

    it('rewinds onto a new generation and ignores the previous inner run', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'rewind-0001',
        prompt: 'first draft',
        agents: ['agent-a', 'agent-b']
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');
      const previous = submitted.run.branches!.map((branch) => branch.innerRunId);
      const rewound = await collab.rewind(submitted.run.id);
      expect(rewound.outcome).toBe('accepted');
      const next = rewound.outcome === 'accepted' ? rewound.run : undefined;
      expect(next?.status).toBe('running');
      expect(next?.attemptCount).toBe(2);
      const current = next?.branches?.map((branch) => branch.innerRunId) ?? [];
      expect(current).toHaveLength(2);
      expect(current.some((id) => previous.includes(id))).toBe(false);

      expect(await runs.dispatchAll()).toBeGreaterThanOrEqual(2);
      const converged = await collab.reconcile(submitted.run.id);
      expect(converged?.status).toBe('succeeded');
      expect(converged?.branches?.map((branch) => branch.innerRunId)).toEqual(current);
      for (const innerId of previous) {
        const old = await handle.runs.getRun(innerId!);
        expect(old?.status).toBe('canceled');
      }
    });

    it('pauses and continues a running outer run', async () => {
      const handle = await make();
      const { collab } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'pause-00001',
        prompt: 'pause me'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      const paused = await collab.command(submitted.run.id, 'pause');
      expect(paused.outcome).toBe('accepted');
      const pausedRun = paused.outcome === 'accepted' ? paused.run : undefined;
      expect(pausedRun?.status).toBe('paused');

      const wrongPause = await collab.command(submitted.run.id, 'pause');
      expect(wrongPause).toMatchObject({ outcome: 'rejected', reason: 'not-running' });

      const continued = await collab.command(submitted.run.id, 'continue');
      expect(continued.outcome).toBe('accepted');
      const continuedRun = continued.outcome === 'accepted' ? continued.run : undefined;
      expect(continuedRun?.status).toBe('running');
    });

    it('rejects commands that violate their preconditions', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);
      const submitted = await collab.submitRun({
        collaborationId: collaboration.id,
        requestKey: 'reject-00001',
        prompt: 'matrix'
      });
      if (submitted.outcome !== 'created') throw new Error('expected created');

      // interrupt is refused while cancellation owns the run (covered in the
      // deferred-cancel scenario); resume/interrupt have their own gates here.
      const resumed = await collab.command(submitted.run.id, 'resume');
      expect(resumed).toMatchObject({ outcome: 'rejected', reason: 'not-interrupted' });
      const asked = await collab.askInput('crun_missing', 'any');
      expect(asked).toMatchObject({ outcome: 'rejected', reason: 'run-missing' });

      expect(await runs.dispatchAll()).toBe(1);
      await collab.reconcile(submitted.run.id);
      const succeeded = await collab.getOuterRun(submitted.run.id);
      expect(succeeded?.status).toBe('succeeded');
      const retrySucceeded = await collab.command(submitted.run.id, 'retry');
      expect(retrySucceeded).toMatchObject({ outcome: 'rejected', reason: 'run-terminal' });
      const interruptTerminal = await collab.command(submitted.run.id, 'interrupt');
      expect(interruptTerminal).toMatchObject({ outcome: 'rejected', reason: 'run-terminal' });
    });

    it('recovers crashed outer runs through reconcile', async () => {
      const handle = await make();
      const { collab, runs } = await makeStack(handle, new EchoModelAdapter());
      const collaboration = await makeCollaboration(collab);

      // Crash between createOuterRun and startAttempt: stuck in received.
      const stuck = await handle.collab.createOuterRun({
        runId: 'crun_crash_received1',
        collaborationId: collaboration.id,
        scope: SCOPE,
        requestKey: 'crash-recv-01',
        requestDigest: 'deadbeef',
        maxAttempts: 2,
        prompt: 'recovered before planning',
        now: new Date(BASE_MS)
      });
      expect(stuck.outcome).toBe('created');
      const restarted = await collab.reconcile('crun_crash_received1');
      expect(restarted?.status).toBe('running');
      expect(restarted?.innerRunId).toBeTruthy();

      // Crash between queued and the running bookkeeping with the inner
      // already finished: convergence must record the settled fact.
      const inner = await runs.submit({
        idempotencyKey: 'crash-queued-01',
        prompt: 'finished elsewhere',
        tools: []
      });
      if (inner.outcome !== 'created') throw new Error('expected inner created');
      expect(await runs.dispatchAll()).toBe(2);
      let version = 0;
      const queued = await handle.collab.createOuterRun({
        runId: 'crun_crash_queued1',
        collaborationId: collaboration.id,
        scope: SCOPE,
        requestKey: 'crash-queued-01',
        requestDigest: 'deadbeef',
        maxAttempts: 2,
        prompt: 'recovered after inner completion',
        now: new Date(BASE_MS)
      });
      expect(queued.outcome).toBe('created');
      const planned = await handle.collab.updateOuterRun(
        'crun_crash_queued1',
        version,
        { status: 'planning' },
        new Date(BASE_MS)
      );
      expect(planned?.status).toBe('planning');
      version = planned!.version;
      const queuedRun = await handle.collab.updateOuterRun(
        'crun_crash_queued1',
        version,
        { status: 'queued', innerRunId: inner.run.id, attemptCount: 1 },
        new Date(BASE_MS)
      );
      expect(queuedRun?.status).toBe('queued');

      const converged = await collab.reconcile('crun_crash_queued1');
      expect(converged?.status).toBe('succeeded');

      // reconcileAll sweeps the still-running recovered run to its settled fact.
      const advanced = await collab.reconcileAll();
      expect(advanced).toBeGreaterThanOrEqual(1);
      const recovered = await collab.getOuterRun('crun_crash_received1');
      expect(recovered?.status).toBe('succeeded');
    });
  });
}

collabContract('in-memory', async () => ({
  collab: new InMemoryCollaborationStore(),
  runs: new InMemoryRunStore()
}));

const databaseConfig = resolve('.local/test-database.yaml');
if (existsSync(databaseConfig)) {
  const resources: { pool: Pool; schema: string }[] = [];
  afterEach(async () => {
    for (const { pool, schema } of resources.splice(0).reverse()) {
      try {
        await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    }
  });
  collabContract('PostgreSQL', async () => {
    const config = await loadConfig(databaseConfig);
    if (!config.database) throw new Error('Integration database is not configured');
    const schema = `collaboration_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    resources.push({ pool, schema });
    // migrate() applies 0007, which scopes collaboration_runs_request to
    // (tenant_id, workspace_id, collaboration_id, request_key).
    await migrate(pool, resolve('migrations'), schema);
    return {
      collab: new PgCollaborationStore(pool, { pollIntervalMs: 25 }),
      runs: new PgRunStore(pool),
      pool
    };
  });
}
