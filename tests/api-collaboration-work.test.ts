import { afterEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { Context } from 'cordis';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { InMemoryCollaborationStore, CollaborationService } from '@keeco/collaboration';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  EchoModelAdapter
} from '@keeco/agent-runtime';
import { createCollaborationWorkPlugin } from '@keeco/execution-plane';
import { registerCollaborationWorkRoutes } from '../apps/api/src/collaboration-work.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';
import { buildApp } from '../apps/api/src/app.js';
import { workFixture } from './helpers/collaboration-work.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('collaboration work HTTP and Cordis ownership', () => {
  it('completes the workflow through production routes with three separately authenticated participants', async () => {
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 3_600_000,
      rememberMeTtlMs: 3_600_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 1000 })
    });
    for (const name of ['owner', 'producer', 'reviewer'])
      await identity.createUser({
        email: `${name}@work.test`,
        displayName: name,
        password: 'work-flow-password-1'
      });
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
      identity
    });
    const app = built.app;
    cleanup.push(() => app.close());
    const login = async (name: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: `${name}@work.test`, password: 'work-flow-password-1' }
      });
      expect(response.statusCode, response.body).toBe(200);
      const header = response.headers['set-cookie'];
      const cookie = (Array.isArray(header) ? header[0]! : header!).split(';')[0]!;
      const me = await app.inject({ url: '/api/v1/me', headers: { cookie } });
      return { cookie, id: me.json().id as string };
    };
    const owner = await login('owner');
    const producer = await login('producer');
    const reviewer = await login('reviewer');
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: owner.cookie },
      payload: { kind: 'group', purpose: 'general', title: 'Review team', ownerId: owner.id }
    });
    expect(created.statusCode, created.body).toBe(201);
    const cid = created.json().collaboration.collaborationId as string;
    const invite = async (who: typeof producer, role: 'contributor' | 'reviewer') => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${cid}/participants`,
        headers: { cookie: owner.cookie },
        payload: {
          principalType: 'human',
          principalId: who.id,
          role,
          scope: 'collaboration',
          actorType: 'human',
          actorId: owner.id
        }
      });
      expect(response.statusCode, response.body).toBe(201);
      const accepted = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${cid}/participation/accept`,
        headers: { cookie: who.cookie },
        payload: {}
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
      return accepted.json().participantId as string;
    };
    const assigneeId = await invite(producer, 'contributor');
    const reviewerId = await invite(reviewer, 'reviewer');
    const url = `/api/v1/collaborations/${cid}/work-items`;
    const offered = await app.inject({
      method: 'POST',
      url,
      headers: { cookie: owner.cookie },
      payload: {
        requestKey: 'offer',
        title: 'Report',
        objective: 'Produce analysis',
        acceptanceCriteria: 'Reviewed sources',
        assigneeId,
        reviewerId
      }
    });
    expect(offered.statusCode, offered.body).toBe(201);
    const workId = offered.json().work.id as string;
    // Both transports share one command receipt and authority, with real session cookies.
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/collaboration-protocol',
      headers: { cookie: owner.cookie },
      payload: {
        protocol: 'keeco.collaboration-work',
        requestId: 'protocol-retry',
        offer: { versions: ['0.1'], requiredCapabilities: ['command-receipts'] },
        collaborationId: cid,
        method: 'work.create',
        params: {
          requestKey: 'offer',
          title: 'Report',
          objective: 'Produce analysis',
          acceptanceCriteria: 'Reviewed sources',
          assigneeId,
          reviewerId
        }
      }
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toMatchObject({
      ok: true,
      requestId: 'protocol-retry',
      result: { duplicate: true, work: offered.json().work }
    });
    const send = async (who: typeof owner, expectedVersion: number, action: string, more = {}) => {
      const result = await app.inject({
        method: 'POST',
        url: `${url}/${workId}/commands`,
        headers: { cookie: who.cookie },
        payload: { requestKey: `${action}-${expectedVersion}`, expectedVersion, action, ...more }
      });
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    };
    await send(producer, 1, 'accept');
    await send(producer, 2, 'submit', { summary: 'Reviewed evidence attached in report' });
    await send(reviewer, 3, 'review', {
      submissionVersion: 3,
      decision: 'approve',
      reason: 'Criteria satisfied'
    });
    expect((await send(owner, 4, 'complete')).work.status).toBe('completed');
  });

  it('uses the existing Agent execution result as evidence without treating execution success as acceptance', async () => {
    const f = await workFixture(new InMemoryCollaborationStore());
    const ledger = new InMemoryRunStore();
    const runs = new AgentRunService({
      scope: f.scope,
      store: ledger,
      authority: 'work-test',
      targets: [new LocalTrustedTarget(new EchoModelAdapter(), [])]
    });
    cleanup.push(() => runs.quiesce());
    const collaboration = new CollaborationService({
      store: f.store,
      runs,
      runLedger: ledger,
      scope: f.scope
    });
    const launched = await collaboration.submitRun({
      collaborationId: f.id,
      requestKey: 'agent-evidence',
      prompt: 'Create report'
    });
    if (launched.outcome !== 'created') throw new Error('Run was not created');
    await runs.dispatchAll();
    const result = await collaboration.reconcile(launched.run.id);
    expect(result?.status).toBe('succeeded');
    const work = (await f.create()).work;
    await f.service.command(f.actor('producer'), f.id, work.id, {
      requestKey: 'take',
      action: 'accept',
      expectedVersion: 1
    });
    const submitted = await f.service.command(f.actor('producer'), f.id, work.id, {
      requestKey: 'submit',
      action: 'submit',
      expectedVersion: 2,
      summary: 'Agent output for review',
      evidence: { runId: result!.id, version: result!.version }
    });
    expect(submitted.work.status).toBe('submitted');
    expect((await ledger.listRuns(f.scope, { limit: 10 })).length).toBe(1);
    await expect(
      f.service.command(f.actor('owner'), f.id, work.id, {
        requestKey: 'premature-completion',
        action: 'complete',
        expectedVersion: 3
      })
    ).rejects.toThrow('work_conflict');
  });
  it('derives actors from the session, preserves CAS errors and serves bounded task pages', async () => {
    const f = await workFixture(new InMemoryCollaborationStore());
    const app = Fastify({ logger: false });
    app.decorateRequest('sessionPrincipal', null);
    // Transport-only fixture. The production session guard is not replaced by this header.
    app.addHook('onRequest', async (request) => {
      const id = request.headers['x-test-user'];
      if (typeof id === 'string')
        request.sessionPrincipal = {
          user: { tenantId: f.scope.tenantId, id }
        } as unknown as SessionPrincipal;
    });
    registerCollaborationWorkRoutes(app, f.service, f.scope.workspaceId);
    cleanup.push(() => app.close());
    const url = `/api/v1/collaborations/${f.id}/work-items`;
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers: { 'x-test-user': 'owner' },
          payload: { ...f.createBody, actorId: 'producer' }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers: { 'x-test-user': 'producer' },
          payload: f.createBody
        })
      ).statusCode
    ).toBe(403);
    const created = await app.inject({
      method: 'POST',
      url,
      headers: { 'x-test-user': 'owner' },
      payload: f.createBody
    });
    expect(created.statusCode).toBe(201);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers: { 'x-test-user': 'owner' },
          payload: f.createBody
        })
      ).statusCode
    ).toBe(200);
    const work = created.json().work;
    const cmd = { action: 'accept', requestKey: 'accept', expectedVersion: 1 };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/${work.id}/commands`,
          headers: { 'x-test-user': 'reviewer' },
          payload: cmd
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/${work.id}/commands`,
          headers: { 'x-test-user': 'producer' },
          payload: cmd
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/${work.id}/commands`,
          headers: { 'x-test-user': 'producer' },
          payload: { ...cmd, requestKey: 'stale' }
        })
      ).statusCode
    ).toBe(409);
    const page = await app.inject({
      url: `${url}?limit=1`,
      headers: { 'x-test-user': 'observer' }
    });
    expect(page.json()).toMatchObject({ items: [{ status: 'active' }], nextCursor: work.id });
    expect(
      (
        await app.inject({ url: `${url}?afterId=${work.id}`, headers: { 'x-test-user': 'owner' } })
      ).json()
    ).toEqual({ items: [], nextCursor: null });
    await f.add('new-user', 'contributor', false);
    const invitation = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${f.id}/participation/accept`,
      headers: { 'x-test-user': 'new-user' },
      payload: {}
    });
    expect(invitation.statusCode).toBe(200);
    expect(invitation.json().status).toBe('active');
    await f.service.close();
    expect((await app.inject({ url, headers: { 'x-test-user': 'owner' } })).statusCode).toBe(503);
  });

  it('withdraws the Cordis service and waits for an in-flight transaction to settle', async () => {
    const store = new InMemoryCollaborationStore();
    const f = await workFixture(store);
    const original = store.mutateWork.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.mutateWork = async (input) => {
      await gate;
      return original(input);
    };
    const ctx = new Context();
    const fiber = ctx.plugin(createCollaborationWorkPlugin(store));
    await fiber;
    const service = ctx.collaborationWork.work;
    const pending = service.create(f.actor('owner'), f.id, f.createBody);
    let released = false;
    const closing = fiber.dispose().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);
    release();
    await pending;
    await closing;
    await expect(service.list(f.actor('owner'), f.id)).rejects.toThrow('work_unavailable');
    expect(await f.service.list(f.actor('owner'), f.id)).toHaveLength(1);
  });

  it('registers the production routes while refusing anonymous use in the local profile', async () => {
    const app = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => app.app.close());
    const response = await app.app.inject({ url: '/api/v1/collaborations/missing/work-items' });
    expect(response.statusCode, response.body).toBe(401);
  });
});
