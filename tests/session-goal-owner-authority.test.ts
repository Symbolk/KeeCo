import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { registerSessionGoalRoutes } from '../apps/api/src/session-goals.js';

it.each(['list', 'create', 'control'] as const)(
  'rejects unavailable host authority before goal %s reads or writes',
  async (action) => {
    const app = Fastify();
    const touched = vi.fn(() => {
      throw new Error('must not reach goal authority');
    });
    registerSessionGoalRoutes(app, {
      goals: {
        listForActor: touched,
        creationId: touched,
        createGoal: touched,
        controlGoal: touched
      } as never,
      admission: {} as never,
      resolveActor: () => ({ tenantId: newEntityId(), userId: newEntityId() }),
      authorityCeiling: {
        factsOf: () => ({ ok: false, code: 'owner_revoked', message: 'Owner unavailable' })
      },
      workspaceId: 'personal',
      kick: touched
    });
    try {
      const url = `/api/v1/sessions/${newEntityId()}/goals`;
      const response = await app.inject({
        method: action === 'list' ? 'GET' : 'POST',
        url: action === 'control' ? `${url}/${newEntityId()}/control` : url,
        ...(action === 'list' ? {} : { payload: {} })
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe('owner_revoked');
      expect(touched).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  }
);

it('does not accept a browser-supplied local owner proof in a goal request', async () => {
  const app = Fastify();
  const touched = vi.fn();
  registerSessionGoalRoutes(app, {
    goals: { listForActor: touched, creationId: touched, createGoal: touched } as never,
    admission: {} as never,
    resolveActor: () => ({ tenantId: newEntityId(), userId: newEntityId() }),
    workspaceId: 'personal',
    kick: touched
  });
  try {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${newEntityId()}/goals`,
      payload: {
        creationToken: 'server-issued-credential',
        objective: 'isolated goal',
        quota: { maxWakes: 1 },
        localOwnerAuthentication: { ownerId: newEntityId() }
      }
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_request');
    expect(touched).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
