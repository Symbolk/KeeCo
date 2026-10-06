import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { CoreMemoryService } from '@keeco/memory';
import { registerCollaborationObservationRoutes } from '../apps/api/src/collaboration-observations.js';
import { registerCollaborationDefaultsRoutes } from '../apps/api/src/collaboration-defaults.js';
import { registerCollaborationResourceRoutes } from '../apps/api/src/collaboration-resources.js';
import { registerDocumentCollaborationRoutes } from '../apps/api/src/document-collaboration.js';
import { registerCoreMemoryRoutes } from '../apps/api/src/core-memory.js';

// None of these route modules may rely on a global prefix gate or a local fallback actor.
describe('compatibility auxiliary reads require a Session principal', () => {
  it('fails anonymous reads closed before storage or configured fallback actors', async () => {
    const app = Fastify();
    const read = vi.fn(async () => null);
    const actor = vi.fn(() => ({ tenantId: 'local', userId: 'fallback-owner' }));
    registerCollaborationObservationRoutes(app, null);
    registerCollaborationDefaultsRoutes(app, { read, write: vi.fn() });
    registerCollaborationResourceRoutes(app, null);
    registerDocumentCollaborationRoutes(app, { store: null, resolveActor: actor });
    registerCoreMemoryRoutes(app, { service: {} as CoreMemoryService, resolveActor: actor });
    try {
      for (const url of [
        ...['/api/v1', '/api/self/v1'].flatMap((prefix) => [
          `${prefix}/collaboration-usage?collaborationId=history`,
          `${prefix}/collaboration-activities?collaborationId=history&runId=run`,
          `${prefix}/collaboration-defaults`,
          `${prefix}/collaboration-resources?collaborationId=history`,
          `${prefix}/collaboration-resource-history?collaborationId=history&resourceId=resource`
        ]),
        '/api/v1/documents/document/collaboration',
        '/api/self/v1/core-memory',
        '/api/self/v1/collaboration-memory?collaborationId=history'
      ])
        expect((await app.inject({ url })).statusCode, url).toBe(401);
      expect(read).not.toHaveBeenCalled();
      expect(actor).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
