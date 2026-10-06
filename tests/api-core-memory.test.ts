import { compatPrincipal } from './helpers/compat-principal.js';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  CoreMemoryService,
  MemoryError,
  loadBundledCoreMemoryGuide,
  type CoreMemoryAgentStore,
  type CoreMemoryCollaborationAccess,
  type CoreMemoryCollaborationMemoryStore,
  type CoreMemoryDocument,
  type CoreMemoryIdentitySnapshot,
  type CoreMemoryIdentityStore,
  type CoreMemoryUpdateRequest
} from '@keeco/memory';
import { registerCoreMemoryRoutes } from '../apps/api/src/core-memory.js';

/**
 * P16 batch 2 wiring: the self/collaboration core-memory REST surface —
 * legacy wire shapes consumed by selfCoreMemoryApi and
 * collaborationsApi.memory in the existing frontend, plus the error envelope
 * status mapping. Store/service semantics live in tests/core-memory.test.ts;
 * the buildApp session-guard prefix integration is covered by
 * tests/api-authz.test.ts-style prefix checks through app.ts registration.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const ACTOR = { tenantId: 't-1', userId: 'usr-1' };

function doc(
  entityType: string,
  entityId: string,
  text: string,
  revision: number
): CoreMemoryDocument {
  return {
    entityType: entityType as CoreMemoryDocument['entityType'],
    entityId,
    label: entityId,
    createdBy: '',
    memory: { text, private: '', revision, updatedAt: '2026-09-18T06:00:00Z' }
  };
}

const identities: CoreMemoryIdentityStore = {
  async snapshot(tenantId, viewerUserId, userIds): Promise<CoreMemoryIdentitySnapshot> {
    void viewerUserId;
    return {
      tenant: doc('tenant', tenantId, '全局', 2),
      teams: [],
      users: userIds.map((userId) => doc('user', userId, '偏好', 1))
    };
  },
  async update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument> {
    if (request.expectedRevision !== 1)
      throw new MemoryError('core_memory_revision_conflict', 'conflict');
    return doc('user', request.entityId, request.text, 2);
  }
};

const agents: CoreMemoryAgentStore = {
  async snapshot() {
    return [];
  },
  async update() {
    throw new MemoryError('agent_memory_update_invalid', 'invalid');
  }
};

const collaborationMemory: CoreMemoryCollaborationMemoryStore = {
  async getCollaborationMemory(_actor, collaborationId) {
    return doc('collaboration', collaborationId, '协作事实', 4);
  },
  async updateCollaborationMemory(_actor, request) {
    return doc('collaboration', request.entityId, request.text, 5);
  }
};

const access: CoreMemoryCollaborationAccess = {
  async requireMembership() {},
  async listCollaborators() {
    return [{ principalType: 'human', principalId: ACTOR.userId, role: 'owner', status: 'active' }];
  }
};

async function makeRest(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (request) => {
    request.sessionPrincipal = compatPrincipal(ACTOR.tenantId, ACTOR.userId);
  });
  registerCoreMemoryRoutes(app, {
    service: new CoreMemoryService({
      collaborations: access,
      memory: collaborationMemory,
      identities,
      agents,
      guide: loadBundledCoreMemoryGuide()
    }),
    resolveActor: () => ACTOR
  });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

describe('core-memory REST wiring', () => {
  it('GET /api/self/v1/core-memory returns the SelfCoreMemoryView wire shape', async () => {
    const app = await makeRest();
    const response = await app.inject({ url: '/api/self/v1/core-memory' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user).toMatchObject({
      entityType: 'user',
      entityId: 'usr-1',
      layer: 'user',
      text: '偏好',
      private: '',
      revision: 1,
      updatedAt: '2026-09-18T06:00:00Z',
      canEditText: true,
      canViewPrivate: true,
      canEditPrivate: true,
      privateAvailableToAgents: false
    });
    expect(body.teams).toEqual([]);
    expect(body.tenant).toMatchObject({ entityType: 'tenant', layer: 'tenant', text: '全局' });
    // Private only appears on documents the viewer may see.
    expect(body.tenant.private).toBeUndefined();
  });

  it('POST /api/self/v1/core-memory/update maps CAS conflicts to 409', async () => {
    const app = await makeRest();
    const updated = await app.inject({
      method: 'POST',
      url: '/api/self/v1/core-memory/update',
      payload: { section: 'text', text: '新偏好', expectedRevision: 1 }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      entityType: 'user',
      entityId: 'usr-1',
      layer: 'user',
      text: '新偏好',
      revision: 2,
      canViewPrivate: true
    });
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/self/v1/core-memory/update',
      payload: { section: 'text', text: '再次', expectedRevision: 7 }
    });
    // The fake store rejects every revision other than 1 as a conflict…
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('core_memory_revision_conflict');
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/self/v1/core-memory/update',
      payload: { section: 'bogus', text: 'x', expectedRevision: 1 }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('core_memory_update_invalid');
  });

  it('GET /api/self/v1/collaboration-memory returns the snapshot wire shape', async () => {
    const app = await makeRest();
    const response = await app.inject({
      url: '/api/self/v1/collaboration-memory?collaborationId=col-1'
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.collaborationId).toBe('col-1');
    expect(Array.isArray(body.documents)).toBe(true);
    expect(body.documents.map((d: { layer: string }) => d.layer)).toEqual([
      'tenant',
      'user',
      'collaboration'
    ]);
    const collaboration = body.documents.at(-1);
    expect(collaboration).toMatchObject({
      entityType: 'collaboration',
      entityId: 'col-1',
      text: '协作事实',
      revision: 4,
      canEditText: true
    });
    expect(body.contributions).toHaveLength(5);
    expect(body.contributions.map((c: { layer: string }) => c.layer)).toEqual([
      'tenant',
      'team',
      'user',
      'agent',
      'collaboration'
    ]);
    expect(body.privateMemoryAvailableToAgents).toBe(true);
  });

  it('POST /api/self/v1/collaboration-memory/update returns the updated document', async () => {
    const app = await makeRest();
    const updated = await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-memory/update',
      payload: {
        collaborationId: 'col-1',
        entityType: 'collaboration',
        entityId: 'col-1',
        section: 'text',
        text: '更新后的事实',
        expectedRevision: 4
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      entityType: 'collaboration',
      entityId: 'col-1',
      text: '更新后的事实',
      revision: 5
    });
    const missing = await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-memory/update',
      payload: {
        collaborationId: 'col-1',
        entityType: 'agent',
        entityId: 'agt-missing',
        section: 'text',
        text: 'x',
        expectedRevision: 1
      }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('core_memory_not_found');
  });
});
