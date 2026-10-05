import { cordisSessionItems, type CordisCatalogReader } from './cordis-plugin-views.js';
import type { PluginCatalog } from '@keeco/agent-platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface SessionPluginRouteOptions {
  catalog: PluginCatalog | null;
  cordis?: CordisCatalogReader;
  workspaceId: string;
  resolveActor: (
    request: FastifyRequest
  ) =>
    | { tenantId: string; userId: string }
    | null
    | Promise<{ tenantId: string; userId: string } | null>;
}

/**
 * Product plugin catalog for entry-plan composition. The canonical endpoint
 * follows the unified `/api/v1` convention; the runtime path is a thin alias
 * retained for the unchanged frontend.
 */
export function registerSessionPluginRoutes(
  app: FastifyInstance,
  options: SessionPluginRouteOptions
): void {
  const list = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = await options.resolveActor(request);
    if (!actor) {
      return reply.code(401).send({
        error: {
          code: 'authentication_required',
          message: 'Authentication is required.',
          requestId: request.id
        }
      });
    }
    if (!options.cordis) {
      return reply.code(503).send({
        error: {
          code: 'session_plugin_catalog_unavailable',
          message: 'Cordis plugin catalog is unavailable.',
          requestId: request.id
        }
      });
    }
    try {
      const views = options.catalog
        ? await options.catalog.listPlugins(
            {
              tenantId: actor.tenantId,
              userId: actor.userId,
              workspaceIds: [options.workspaceId],
              includeAllScopes: false
            },
            200
          )
        : [];
      const items = cordisSessionItems(await options.cordis(actor), views);
      return reply.send({ items });
    } catch {
      // A failed live binding/approval lookup is not an empty catalog. The
      // chooser must retry instead of telling the user no plugins exist.
      return reply.code(503).send({
        error: {
          code: 'session_plugin_catalog_unavailable',
          message: 'Cordis plugin catalog is unavailable.',
          requestId: request.id
        }
      });
    }
  };

  app.get('/api/v1/session-plugins', list);
  app.get('/api/v1/collaboration-plugins', list);
  app.get('/api/runtime/v1/collaboration-plugins', list);
}

/** Historical HTTP/import compatibility only; same Cordis inventory. */
export const registerCollaborationPluginRoutes = registerSessionPluginRoutes;
export type CollaborationPluginRouteOptions = SessionPluginRouteOptions;
