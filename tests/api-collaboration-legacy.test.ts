import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import {
  EchoModelAdapter,
  InMemoryRunStore,
  AgentRunService,
  LocalTrustedTarget,
  builtinTestCapabilities
} from '@keeco/agent-runtime';
import { CollaborationService, InMemoryCollaborationStore } from '@keeco/collaboration';
import { buildApp } from '../apps/api/src/app.js';
import { registerCollaborationLegacyRoutes } from '../apps/api/src/collaboration-legacy.js';
import { createPlatformRuntime, type PlatformRuntime } from '../apps/api/src/runtime.js';
import type { SessionGuard, SessionPrincipal } from '../apps/api/src/session-auth.js';

/**
 * Legacy /api/self/v1 collaboration REST read models (P06). Assertions mirror
 * the old client's view types (src/client/shared/api/types.ts) and the
 * runFromValue() mandatory-field rules (collaborationRuntime.ts) — a response
 * the old parser would drop is a compatibility bug here.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function app(): Promise<FastifyInstance> {
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
  cleanup.push(() => built.app.close());
  return built.app;
}

async function seedCollaboration(server: FastifyInstance, title: string): Promise<string> {
  const created = await server.inject({
    method: 'POST',
    url: '/api/v1/collaborations',
    payload: { kind: 'group', purpose: 'general', title, ownerId: 'user-1' }
  });
  expect(created.statusCode).toBe(201);
  return (created.json() as { collaboration: { collaborationId: string } }).collaboration
    .collaborationId;
}

async function seedRun(server: FastifyInstance, collaborationId: string): Promise<string> {
  const submitted = await server.inject({
    method: 'POST',
    url: `/api/v1/collaborations/${collaborationId}/runs`,
    payload: { requestKey: `legacy-${collaborationId}-1`, prompt: 'summarize the backlog' }
  });
  expect(submitted.statusCode).toBe(202);
  return (submitted.json() as { run: { runId: string } }).run.runId;
}

describe('legacy collaboration REST read models', () => {
  it('serves collaboration list and detail in the legacy view shape', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'legacy reads');

    const list = await server.inject({ url: '/api/self/v1/collaborations?limit=10' });
    expect(list.statusCode).toBe(200);
    const { data } = list.json() as { data: Record<string, unknown>[] };
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      collaborationId,
      kind: 'group',
      name: 'legacy reads',
      status: 'active',
      purpose: 'general',
      createdBy: { type: 'human', id: 'user-1' },
      version: 1
    });
    expect(data[0]?.['createdAt']).toEqual(expect.any(String));

    const detail = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${collaborationId}`
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ collaborationId, name: 'legacy reads' });

    const missing = await server.inject({
      url: '/api/self/v1/collaboration?collaborationId=colb_nope000'
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('collaboration_not_found');
  });

  it('serves collaborators and the synthesized main thread', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'people');

    const collaborators = await server.inject({
      url: `/api/self/v1/collaborators?collaborationId=${collaborationId}`
    });
    expect(collaborators.statusCode).toBe(200);
    const { data: people } = collaborators.json() as { data: Record<string, unknown>[] };
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      collaborationId,
      principal: { type: 'human', id: 'user-1' },
      role: 'owner',
      scope: 'collaboration',
      status: 'active',
      addedBy: { type: 'human', id: 'user-1' }
    });

    const threads = await server.inject({
      url: `/api/self/v1/collaboration-threads?collaborationId=${collaborationId}`
    });
    expect(threads.statusCode).toBe(200);
    const { data: threadList } = threads.json() as { data: Record<string, unknown>[] };
    expect(threadList).toEqual([
      expect.objectContaining({
        threadId: ':main',
        collaborationId,
        type: 'main',
        title: 'people',
        status: 'active'
      })
    ]);
  });

  it('serves the membership writes: add, self join validation, remove', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'membership writes');

    const added = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators',
      payload: { collaborationId, principalType: 'human', principalId: 'user-2', role: 'reviewer' }
    });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({
      collaborator: {
        collaborationId,
        principal: { type: 'human', id: 'user-2' },
        role: 'reviewer',
        status: 'invited'
      }
    });

    const joinMissing = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/join',
      payload: {}
    });
    expect(joinMissing.statusCode).toBe(400);
    const joinUnknown = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/join',
      payload: { collaborationId: 'colb_nope000' }
    });
    expect(joinUnknown.statusCode).toBe(404);
    expect(joinUnknown.json().error.code).toBe('collaboration_not_found');

    const removed = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/remove',
      payload: { collaborationId, principalType: 'human', principalId: 'user-2' }
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({
      collaborator: { principal: { id: 'user-2' }, status: 'removed' }
    });
    const again = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/remove',
      payload: { collaborationId, principalType: 'human', principalId: 'user-2' }
    });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.code).toBe('participant_not_found');
  });

  it('serves message and event history with legacy cursors', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'history');
    await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: 'user-1', content: 'first note' }
    });

    const messages = await server.inject({
      url: `/api/self/v1/collaboration-messages?collaborationId=${collaborationId}&threadId=:main&afterSequence=0`
    });
    expect(messages.statusCode).toBe(200);
    const { data: notes } = messages.json() as { data: Record<string, unknown>[] };
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      collaborationId,
      threadId: ':main',
      sequence: 1,
      author: { type: 'human', id: 'user-1' },
      type: 'text',
      content: 'first note',
      replyToMessageId: ''
    });

    const events = await server.inject({
      url: `/api/self/v1/collaboration-events?collaborationId=${collaborationId}&afterSequence=0`
    });
    expect(events.statusCode).toBe(200);
    const { data: rows } = events.json() as { data: Record<string, unknown>[] } as {
      data: Record<string, unknown>[];
    };
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows[0]).toMatchObject({
      eventId: `${collaborationId}:1`,
      collaborationId,
      sequence: 1,
      type: 'collaboration.created',
      actor: { type: 'service', id: 'keeco' }
    });
    // Cursor paging: everything after sequence 2 starts at 3.
    const tail = await server.inject({
      url: `/api/self/v1/collaboration-events?collaborationId=${collaborationId}&afterSequence=2`
    });
    const tailRows = (tail.json() as { data: { sequence: number }[] }).data;
    expect(tailRows[0]?.sequence).toBe(3);
  });

  it('serves run summaries, state history and a run detail the legacy parser accepts', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'runs');
    const runId = await seedRun(server, collaborationId);

    const summaries = await server.inject({ url: '/api/self/v1/collaboration-runs?limit=10' });
    expect(summaries.statusCode).toBe(200);
    const { data: rows } = summaries.json() as { data: Record<string, unknown>[] };
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      collaborationId,
      mainThreadId: ':main',
      purpose: 'general',
      title: 'runs',
      message: 'summarize the backlog',
      latestRunId: runId,
      triggerKind: 'interactive',
      executionMode: 'interactive'
    });

    const state = await server.inject({
      url: `/api/self/v1/collaboration-state?collaborationId=${collaborationId}`
    });
    expect(state.statusCode).toBe(200);
    const view = state.json() as Record<string, unknown>;
    expect(view).toMatchObject({
      collaborationId,
      title: 'runs',
      mainThreadId: ':main',
      purpose: 'general',
      hasMoreRuns: false
    });
    const runs = view['runs'] as Record<string, unknown>[];
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ runId, message: 'summarize the backlog' });
    expect(view['nextRunCursor']).toMatchObject({ runId });

    const detail = await server.inject({
      url: `/api/self/v1/collaboration-run?collaborationId=${collaborationId}&runId=${runId}`
    });
    expect(detail.statusCode).toBe(200);
    const run = detail.json() as Record<string, unknown>;
    // runFromValue() mandatory fields, one by one.
    expect(run['collaborationId']).toBe(collaborationId);
    expect(run['runId']).toBe(runId);
    expect(run['message']).toBe('summarize the backlog');
    expect(run['goal']).toMatchObject({
      id: runId,
      title: 'summarize the backlog',
      outcome: '',
      successCriteria: []
    });
    expect([
      'received',
      'planning',
      'queued',
      'running',
      'waiting_input',
      'paused',
      'interrupted',
      'cancelling',
      'succeeded',
      'partial',
      'failed',
      'cancelled'
    ]).toContain(run['status']);
    expect(['adaptive', 'focused', 'parallel']).toContain(run['collaborationMode']);
    const presentation = run['presentation'] as Record<string, unknown>;
    expect(['active', 'waiting', 'terminal']).toContain(presentation['lifecycle']);
    expect(presentation['stage']).toEqual(expect.any(Number));
    expect(Array.isArray(presentation['allowedActions'])).toBe(true);
    expect(run['goal']).toEqual(expect.any(Object));
    expect(Array.isArray(run['steps'])).toBe(true);
    expect(run['usage']).toEqual(expect.any(Object));
    expect(run['createdAt']).toEqual(expect.any(String));
    expect(run['updatedAt']).toEqual(expect.any(String));

    const wrongCollab = await server.inject({
      url: `/api/self/v1/collaboration-run?collaborationId=colb_other00&runId=${runId}`
    });
    expect(wrongCollab.statusCode).toBe(404);
  });

  it('projects the latest prompt in a multi-turn summary without replacing earlier history', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'first-turn title');
    const firstRunId = await seedRun(server, collaborationId);
    // This fixture checks the latest prompt projection, not the documented
    // id tie-break for two Runs created in the same JavaScript millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: `legacy-${collaborationId}-2`, prompt: 'second-turn message' }
    });
    expect(second.statusCode).toBe(202);
    const secondRunId = (second.json() as { run: { runId: string } }).run.runId;

    const summaries = await server.inject({ url: '/api/self/v1/collaboration-runs?limit=10' });
    expect(summaries.statusCode).toBe(200);
    expect((summaries.json() as { data: Record<string, unknown>[] }).data[0]).toMatchObject({
      title: 'first-turn title',
      message: 'second-turn message',
      latestRunId: secondRunId
    });

    const state = await server.inject({
      url: `/api/self/v1/collaboration-state?collaborationId=${collaborationId}`
    });
    expect(state.statusCode).toBe(200);
    const runs = (state.json() as { runs: Array<{ runId: string; message: string }> }).runs;
    expect(runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runId: firstRunId, message: 'summarize the backlog' }),
        expect.objectContaining({ runId: secondRunId, message: 'second-turn message' })
      ])
    );
  });
});

describe('legacy read models with an active session guard', () => {
  const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };

  /** Resolves the session user from a test header, like the cookie guard does. */
  function headerGuard(): SessionGuard {
    return {
      resolve: async () => null,
      require: async (request, reply) => {
        const userId = request.headers['x-test-user'];
        if (typeof userId !== 'string' || !userId) {
          // Mirror the real guard: the 401 envelope is sent here, not by routes.
          await reply.code(401).send({
            error: {
              code: 'invalid_credentials',
              message: 'Authentication required',
              requestId: request.id
            }
          });
          return null;
        }
        return { user: { id: userId, tenantId: SCOPE.tenantId } } as unknown as SessionPrincipal;
      },
      verifyUpgrade: async () => ({ status: 401 })
    };
  }

  async function guardedApp(): Promise<{
    server: FastifyInstance;
    collab: CollaborationService;
    runtime: PlatformRuntime;
  }> {
    const runtime = await createPlatformRuntime(64);
    let idSeq = 0;
    const makeId = (prefix: string) => `${prefix}_lg${(idSeq++).toString(36).padStart(6, '0')}`;
    const runStore = new InMemoryRunStore();
    const runs = new AgentRunService({
      store: runStore,
      targets: [new LocalTrustedTarget(new EchoModelAdapter(), builtinTestCapabilities())],
      authority: 'legacy-test',
      scope: SCOPE,
      workerId: 'w1',
      makeId
    });
    const collab = new CollaborationService({
      store: new InMemoryCollaborationStore(),
      runs,
      runLedger: runStore,
      scope: SCOPE,
      makeId
    });
    const server = Fastify({ logger: false });
    registerCollaborationLegacyRoutes(server, {
      service: collab,
      monitor: runtime.monitor,
      guard: headerGuard(),
      workspaceId: SCOPE.workspaceId
    });
    cleanup.push(async () => {
      await server.close();
      await runtime.close();
    });
    return { server, collab, runtime };
  }

  it('rejects anonymous calls and non-members, serves members', async () => {
    const { server, collab } = await guardedApp();
    const created = await collab.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'gated',
      ownerId: 'user-1'
    });

    const anonymous = await server.inject({ url: '/api/self/v1/collaborations' });
    expect(anonymous.statusCode).toBe(401);

    const member = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${created.id}`,
      headers: { 'x-test-user': 'user-1' }
    });
    expect(member.statusCode).toBe(200);
    expect(member.json()).toMatchObject({ collaborationId: created.id, name: 'gated' });

    const outsider = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${created.id}`,
      headers: { 'x-test-user': 'user-2' }
    });
    expect(outsider.statusCode).toBe(403);
    expect(outsider.json().error.code).toBe('forbidden');

    // List endpoints are filtered to the caller's memberships.
    const memberList = await server.inject({
      url: '/api/self/v1/collaborations',
      headers: { 'x-test-user': 'user-1' }
    });
    expect((memberList.json() as { data: unknown[] }).data).toHaveLength(1);
    const outsiderList = await server.inject({
      url: '/api/self/v1/collaborations',
      headers: { 'x-test-user': 'user-2' }
    });
    expect((outsiderList.json() as { data: unknown[] }).data).toHaveLength(0);
  });

  it('does not let a known collaboration ID grant or revoke membership', async () => {
    const { server, collab } = await guardedApp();
    const created = await collab.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'private',
      ownerId: 'user-1'
    });
    const headers = { 'x-test-user': 'user-2' };
    const join = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/join',
      headers,
      payload: { collaborationId: created.id }
    });
    const add = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators',
      headers,
      payload: {
        collaborationId: created.id,
        principalType: 'human',
        principalId: 'user-2',
        role: 'owner'
      }
    });
    const remove = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/remove',
      headers,
      payload: { collaborationId: created.id, principalType: 'human', principalId: 'user-1' }
    });

    for (const response of [join, add, remove]) {
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('forbidden');
    }
    expect(await collab.membership(created.id, 'human', 'user-2')).toBeNull();
    expect((await collab.membership(created.id, 'human', 'user-1'))?.status).toBe('active');
  });

  it('keeps the legacy read and membership writes inside the configured workspace', async () => {
    const { server, collab } = await guardedApp();
    const created = await collab.createCollaboration(
      { kind: 'group', purpose: 'general', title: 'other workspace', ownerId: 'user-1' },
      { tenantId: SCOPE.tenantId, workspaceId: 'ws-2' }
    );
    const headers = { 'x-test-user': 'user-1' };
    const read = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${created.id}`,
      headers
    });
    const add = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators',
      headers,
      payload: {
        collaborationId: created.id,
        principalType: 'human',
        principalId: 'user-2',
        role: 'contributor'
      }
    });

    expect(read.statusCode).toBe(403);
    expect(add.statusCode).toBe(403);
    expect(await collab.membership(created.id, 'human', 'user-2')).toBeNull();
  });

  it('returns only an existing invitation without changing its role', async () => {
    const { server, collab } = await guardedApp();
    const created = await collab.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'invitation',
      ownerId: 'user-1'
    });
    await collab.addParticipant({
      collaborationId: created.id,
      principalType: 'human',
      principalId: 'user-2',
      role: 'reviewer',
      participantScope: 'collaboration',
      actorType: 'human',
      actorId: 'user-1'
    });
    const join = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators/join',
      headers: { 'x-test-user': 'user-2' },
      payload: { collaborationId: created.id }
    });

    expect(join.statusCode).toBe(200);
    expect(join.json().collaborator).toMatchObject({
      principal: { type: 'human', id: 'user-2' },
      role: 'reviewer',
      status: 'invited'
    });
    expect((await collab.membership(created.id, 'human', 'user-2'))?.role).toBe('reviewer');
    const unauthorizedAdd = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators',
      headers: { 'x-test-user': 'user-2' },
      payload: {
        collaborationId: created.id,
        principalType: 'human',
        principalId: 'user-3',
        role: 'contributor'
      }
    });
    expect(unauthorizedAdd.statusCode).toBe(403);
    expect(await collab.membership(created.id, 'human', 'user-3')).toBeNull();

    const ownerAdd = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborators',
      headers: { 'x-test-user': 'user-1' },
      payload: {
        collaborationId: created.id,
        principalType: 'human',
        principalId: 'user-3',
        role: 'contributor'
      }
    });
    expect(ownerAdd.statusCode).toBe(201);
    expect((await collab.membership(created.id, 'human', 'user-3'))?.status).toBe('invited');
  });
});

describe('legacy collaboration rename (P19 batch 24)', () => {
  it('renames with the CAS contract: bumps version, emits collaboration.renamed', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'before rename');

    const renamed = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: { collaborationId, name: 'after rename', expectedVersion: 1 }
    });
    expect(renamed.statusCode).toBe(200);
    const body = renamed.json() as {
      collaboration: Record<string, unknown>;
      event: Record<string, unknown>;
    };
    expect(body.collaboration).toMatchObject({
      collaborationId,
      name: 'after rename',
      version: 2
    });
    expect(body.event).toMatchObject({
      collaborationId,
      type: 'collaboration.renamed',
      actor: { type: 'human', id: 'keeco' },
      payload: { name: 'after rename', previousName: 'before rename' }
    });
    expect(body.event['sequence']).toEqual(expect.any(Number));

    // The event journal records the rename (monotonic replay source).
    const events = await server.inject({
      url: `/api/self/v1/collaboration-events?collaborationId=${collaborationId}&afterSequence=0`
    });
    expect(events.statusCode).toBe(200);
    const journal = (events.json() as { data: { type: string; payload: unknown }[] }).data;
    expect(journal.some((entry) => entry.type === 'collaboration.renamed')).toBe(true);

    // The detail read reflects the new title and version.
    const detail = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${collaborationId}`
    });
    expect(detail.json()).toMatchObject({ name: 'after rename', version: 2 });
  });

  it('rejects stale expectedVersion and drifted expectedName with 409, no mutation', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'cas guard');

    const staleVersion = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: { collaborationId, name: 'x', expectedVersion: 99 }
    });
    expect(staleVersion.statusCode).toBe(409);
    expect(staleVersion.json().error.code).toBe('version_conflict');

    const driftedName = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: {
        collaborationId,
        name: 'y',
        expectedVersion: 1,
        expectedName: 'some other name'
      }
    });
    expect(driftedName.statusCode).toBe(409);
    expect(driftedName.json().error.code).toBe('version_conflict');

    // A conflict bumps nothing.
    const detail = await server.inject({
      url: `/api/self/v1/collaboration?collaborationId=${collaborationId}`
    });
    expect(detail.json()).toMatchObject({ name: 'cas guard', version: 1 });
  });

  it('rejects malformed input and unknown collaborations honestly', async () => {
    const server = await app();
    const collaborationId = await seedCollaboration(server, 'validation');

    const missingVersion = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: { collaborationId, name: 'no version' }
    });
    expect(missingVersion.statusCode).toBe(400);
    expect(missingVersion.json().error.code).toBe('invalid_rename');

    const emptyName = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: { collaborationId, name: '   ', expectedVersion: 1 }
    });
    expect(emptyName.statusCode).toBe(400);

    const unknown = await server.inject({
      method: 'POST',
      url: '/api/self/v1/collaborations/rename',
      payload: { collaborationId: 'colb_nope000', name: 'ghost', expectedVersion: 1 }
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('collaboration_not_found');
  });
});
