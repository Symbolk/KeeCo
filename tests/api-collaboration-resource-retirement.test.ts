import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { CollaborationResourceService } from './helpers/retired-execution/index.js';
import { registerCollaborationResourceRoutes } from './helpers/retired-api/collaboration-resources.js';

describe('C5 retired resource writes', () => {
  it('directs authenticated writes to Session resources without invoking the old catalog', async () => {
    const app = Fastify();
    app.decorateRequest('sessionPrincipal', null);
    app.addHook('onRequest', async (request) => {
      request.sessionPrincipal = { user: { id: 'user', tenantId: 'tenant' } } as never;
    });
    const save = vi.fn();
    registerCollaborationResourceRoutes(app, { save } as unknown as CollaborationResourceService);
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/self/v1/collaboration-resources',
        payload: {}
      });
      expect(response.statusCode).toBe(410);
      expect(response.json().error.code).toBe('use_session_resources');
      expect(save).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
