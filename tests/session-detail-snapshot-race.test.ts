import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  createMemorySessionCore,
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  type SessionExecutionPort
} from '@keeco/session';
import { registerSessionRoutes } from '../apps/api/src/sessions.js';

it('does not mark stale live-run facts as covering a settlement committed during the detail read', async () => {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const execution: SessionExecutionPort = {
    preflight: async () => ({ ok: true }),
    submitRun: async () => ({ outcome: 'refused', reason: 'no execution in snapshot test' }),
    cancelRun: async () => true
  };
  const service = new SessionService({ store, admission, execution });
  const tenantId = newEntityId(),
    userId = newEntityId(),
    sessionId = newEntityId(),
    runId = newEntityId();
  const scope = { tenantId };
  await store.createSession({
    sessionId,
    tenantId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: userId,
    title: 'Snapshot race',
    now: new Date()
  });
  const append = (type: string) =>
    store.appendEvents(scope, sessionId, [
      {
        eventId: newEntityId(),
        type,
        source: { kind: 'runtime', id: runId, eventId: newEntityId() },
        actor: { type: 'human', id: userId },
        payload: { runId },
        occurredAt: new Date()
      }
    ]);
  await append('run.started');
  const startHead = await store.eventHead(scope, sessionId);
  const live = vi.spyOn(admission, 'liveRootRun');
  live
    .mockImplementationOnce(async () => {
      // The read has already observed a running root when another writer
      // commits its settlement. Return those observed facts unchanged.
      const observed = { runId, status: 'running' };
      await append('run.settled');
      return observed;
    })
    .mockResolvedValue(null);
  const app = Fastify({ logger: false });
  registerSessionRoutes(app, {
    service,
    store,
    admission,
    workspaceId: 'default',
    resolveActor: () => ({ tenantId, userId })
  });
  try {
    const first = await app.inject({ url: `/api/v1/sessions/${sessionId}` });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({
      eventHead: startHead,
      liveRun: { runId, status: 'running' }
    });
    const currentHead = await store.eventHead(scope, sessionId);
    expect(currentHead).toBeGreaterThan(startHead);
    const tail = await store.listEvents(scope, sessionId, {
      afterSeq: first.json().eventHead,
      limit: 10
    });
    expect(tail.events.map((event) => event.type)).toEqual(['run.settled']);
    const second = await app.inject({ url: `/api/v1/sessions/${sessionId}` });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toMatchObject({ eventHead: currentHead, liveRun: null });
  } finally {
    live.mockRestore();
    await app.close();
  }
});
