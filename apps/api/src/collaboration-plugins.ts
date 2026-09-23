import type { AgentPluginView, PluginCatalog } from '@keeco/agent-platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface CollaborationPluginRouteOptions {
  catalog: PluginCatalog | null;
  workspaceId: string;
  resolveActor: (
    request: FastifyRequest
  ) =>
    | { tenantId: string; userId: string }
    | null
    | Promise<{ tenantId: string; userId: string } | null>;
}

function catalogItem(view: AgentPluginView) {
  return {
    id: view.pluginKey,
    installationHandle: view.installationHandle,
    packageKey: view.packageKey,
    pluginKey: view.pluginKey,
    contract: 'plugin.invoke',
    category: 'tool',
    name: view.displayName,
    summary: view.description,
    providerName: view.packageKey,
    availability: 'ready' as const,
    configurationRequired: false,
    configurationStatus: 'not_required' as const,
    configurationSource: 'none' as const,
    configurationRevision: view.projectionDigest,
    selectable: true,
    removable: true,
    abilities: view.operations.map((operation) => ({
      id: operation,
      kind: 'tool' as const,
      effect: 'external' as const
    })),
    surfaces: []
  };
}

/**
 * Product plugin catalog for entry-plan composition. The canonical endpoint
 * follows the unified `/api/v1` convention; the runtime path is a thin alias
 * retained for the unchanged frontend.
 */
export function registerCollaborationPluginRoutes(
  app: FastifyInstance,
  options: CollaborationPluginRouteOptions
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
    if (!options.catalog) {
      return reply.code(503).send({
        error: {
          code: 'collaboration_plugin_catalog_unavailable',
          message: 'Collaboration plugin catalog is unavailable.',
          requestId: request.id
        }
      });
    }
    try {
      const views = await options.catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          workspaceIds: [options.workspaceId],
          includeAllScopes: false
        },
        200
      );
      return reply.send({ items: views.map(catalogItem) });
    } catch {
      // A failed live binding/approval lookup is not an empty catalog. The
      // chooser must retry instead of telling the user no plugins exist.
      return reply.code(503).send({
        error: {
          code: 'collaboration_plugin_catalog_unavailable',
          message: 'Collaboration plugin catalog is unavailable.',
          requestId: request.id
        }
      });
    }
  };

  app.get('/api/v1/collaboration-plugins', list);
  app.get('/api/runtime/v1/collaboration-plugins', list);
}
