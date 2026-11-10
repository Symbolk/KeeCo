import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import { newEntityId } from '@keeco/ids';
import { InMemorySkillStore, SkillService } from '@keeco/skills';
import type { SessionPrincipal } from '../../apps/api/src/session-auth.js';
import type { InteractionIdentityDirectory } from '../../apps/api/src/interaction-compose.js';
import { createTaskFlowStore } from '../../apps/api/src/interaction-task-flows.js';
import { registerInteractionTaskFlowRoutes } from '../../apps/api/src/interaction-task-flow-routes.js';

/**
 * WP13 step 1 + step 3 — HTTP reachability of the task-flow routes on a bare
 * Fastify with the exact per-request composition app.ts builds: the real
 * TaskFlowStore over an in-memory Skill system, plus a fake account directory
 * with DELIBERATELY DISTINCT id spaces (AGENTS.md accountId 边界). The cases
 * assert the boundary conversions the routes own: principal → accountId →
 * owner context, and the composition-layer session-ownership proof for
 * session-sourced drafts (a request-body sessionId alone proves nothing).
 */

// The account space and the user space never overlap.
const ACCOUNT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8391';
const ACCOUNT_USER = '0192f6a1-71bd-7e4f-9c3a-1f2e3d4c5b6a';
const TENANT = 'tenant-flow-http';
const OTHER_ACCOUNT = '0192f6a1-face-7e4f-9c3a-1f2e3d4c5b6b';

const profile = {
  name: '周报数据抓取',
  description: '登录内部系统导出上周指标',
  parameters: [{ name: 'weekOffset', description: '0 = 本周', required: true, defaultValue: '0' }],
  preconditions: [{ kind: 'login_required' as const, detail: '需要有效登录态' }],
  verifier: { steps: ['打开导出页', '确认下载完成'] },
  takeoverPoints: [{ on: 'login_expired' as const, instruction: '通知属主重新登录' }],
  instructions: '打开报表页，选择时间范围，点击导出。'
};

interface DirectoryFixture {
  directory: InteractionIdentityDirectory;
  /** session ids this directory resolves to each account; default null. */
  sessions: Map<string, string | null>;
  resolvable: boolean;
}

const makeDirectory = (fixture: Partial<DirectoryFixture> = {}): DirectoryFixture => {
  const state = {
    sessions: new Map(),
    resolvable: true,
    ...fixture
  } as DirectoryFixture;
  state.directory = {
    kind: 'account',
    async subjectOfAuthentication(auth) {
      return auth.kind === 'account-session' ? (state.sessions.get(auth.sessionId) ?? null) : null;
    },
    async subjectOfUser() {
      return null;
    },
    async ownerContextOfSubject(accountId) {
      return state.resolvable && accountId === ACCOUNT
        ? { userId: ACCOUNT_USER, tenantId: TENANT }
        : null;
    }
  };
  return state;
};

interface ServerOptions {
  fixture?: Partial<DirectoryFixture>;
  /** Principal stamp; null leaves requests unauthenticated (401 path). */
  principal?: { accountId?: string | undefined } | null;
  withFlows?: boolean;
}

async function makeServer(options: ServerOptions = {}): Promise<FastifyInstance> {
  const state = makeDirectory(options.fixture);
  const server = Fastify({ logger: false });
  server.decorateRequest('sessionPrincipal', null);
  const principal = 'principal' in options ? options.principal : { accountId: ACCOUNT };
  if (principal !== null)
    server.addHook('onRequest', async (request) => {
      request.sessionPrincipal = {
        user: { id: ACCOUNT_USER },
        accountId: principal.accountId
      } as SessionPrincipal;
    });
  registerInteractionTaskFlowRoutes(server, {
    flows:
      options.withFlows === false
        ? null
        : createTaskFlowStore({ skills: new SkillService(new InMemorySkillStore()) }),
    directory: state.directory
  });
  await server.ready();
  return server;
}

const createFlow = async (server: FastifyInstance): Promise<string> => {
  const response = await server.inject({
    method: 'POST',
    url: '/api/v1/interactions/task-flows',
    payload: { name: profile.name, description: profile.description }
  });
  expect(response.statusCode).toBe(201);
  return response.json().skillId as string;
};

describe('task-flow routes (boundary conversions)', () => {
  it('401 without a session principal', async () => {
    const server = await makeServer({ principal: null });
    const response = await server.inject({ method: 'GET', url: '/api/v1/interactions/task-flows' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('authentication_required');
    await server.close();
  });

  it('403 account_resolution_required when the session has no accountId', async () => {
    const server = await makeServer({ principal: { accountId: undefined } });
    const response = await server.inject({ method: 'GET', url: '/api/v1/interactions/task-flows' });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('account_resolution_required');
    await server.close();
  });

  it('403 account_resolution_required when the account has no owner context', async () => {
    const server = await makeServer({ fixture: { resolvable: false } });
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/interactions/task-flows',
      payload: { name: 'x' }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('account_resolution_required');
    await server.close();
  });

  it('503 when the Skill plane is absent (no fake flows surface)', async () => {
    const server = await makeServer({ withFlows: false });
    const response = await server.inject({ method: 'GET', url: '/api/v1/interactions/task-flows' });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('task_flows_unavailable');
    await server.close();
  });

  it('round-trips create → draft → publish → read over HTTP', async () => {
    const server = await makeServer();
    const skillId = await createFlow(server);

    const saved = await server.inject({
      method: 'PUT',
      url: `/api/v1/interactions/task-flows/${skillId}/draft`,
      payload: { profile }
    });
    expect(saved.statusCode).toBe(200);
    expect(typeof saved.json().contentDigest).toBe('string');

    const published = await server.inject({
      method: 'POST',
      url: `/api/v1/interactions/task-flows/${skillId}/publish`,
      payload: {}
    });
    expect(published.statusCode).toBe(200);
    const revisionId = published.json().revisionId as string;
    expect(published.json().validation.passed).toBe(true);

    const read = await server.inject({
      method: 'GET',
      url: `/api/v1/interactions/task-flows/${skillId}/flow`
    });
    expect(read.statusCode).toBe(200);
    expect(read.json().profile).toEqual(profile);
    expect(read.json().revisionId).toBe(revisionId);

    const versions = await server.inject({
      method: 'GET',
      url: `/api/v1/interactions/task-flows/${skillId}/versions`
    });
    expect(versions.statusCode).toBe(200);
    expect(versions.json().versions).toHaveLength(1);
    await server.close();
  });
});

describe('task-flow routes (session-provenance proof)', () => {
  it('accepts a draft whose session resolves to the calling account', async () => {
    const owned = newEntityId();
    const server = await makeServer({ fixture: { sessions: new Map([[owned, ACCOUNT]]) } });
    const skillId = await createFlow(server);
    const saved = await server.inject({
      method: 'PUT',
      url: `/api/v1/interactions/task-flows/${skillId}/draft`,
      payload: { profile, sessionId: owned }
    });
    expect(saved.statusCode).toBe(200);
    await server.close();
  });

  it('403 session_not_owned for a session of another account or an unknown session', async () => {
    const foreign = newEntityId();
    const unknown = newEntityId();
    const server = await makeServer({
      fixture: { sessions: new Map([[foreign, OTHER_ACCOUNT]]) }
    });
    const skillId = await createFlow(server);
    for (const sessionId of [foreign, unknown]) {
      const saved = await server.inject({
        method: 'PUT',
        url: `/api/v1/interactions/task-flows/${skillId}/draft`,
        payload: { profile, sessionId }
      });
      expect(saved.statusCode).toBe(403);
      expect(saved.json().error.code).toBe('session_not_owned');
    }
    await server.close();
  });
});

describe('task-flow routes (validation gates)', () => {
  it('422 flow_memory_refused for a secret riding the profile over HTTP', async () => {
    const server = await makeServer();
    const skillId = await createFlow(server);
    const saved = await server.inject({
      method: 'PUT',
      url: `/api/v1/interactions/task-flows/${skillId}/draft`,
      payload: { profile: { ...profile, instructions: 'password: hunter2secret' } }
    });
    expect(saved.statusCode).toBe(422);
    expect(saved.json().error.code).toBe('flow_memory_refused');
    await server.close();
  });

  it('400 for an invalid body', async () => {
    const server = await makeServer();
    const skillId = await createFlow(server);
    const saved = await server.inject({
      method: 'PUT',
      url: `/api/v1/interactions/task-flows/${skillId}/draft`,
      payload: { profile: { name: '' } }
    });
    expect(saved.statusCode).toBe(400);
    expect(saved.json().error.code).toBe('invalid_request');
    await server.close();
  });

  it('404 for an unknown flow id', async () => {
    const server = await makeServer();
    const read = await server.inject({
      method: 'GET',
      url: `/api/v1/interactions/task-flows/${newEntityId()}/flow`
    });
    expect(read.statusCode).toBe(404);
    expect(read.json().error.code).toBe('task_flow_not_found');
    await server.close();
  });
});
