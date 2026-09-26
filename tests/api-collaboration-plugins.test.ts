import type { AgentPluginView, PluginAudience } from '@keeco/agent-platform';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerCollaborationPluginRoutes } from '../apps/api/src/collaboration-plugins.js';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const VIEW: AgentPluginView = {
  installationHandle: 'inst-1',
  packageKey: 'keeco.office',
  packageVersion: '1.2.3',
  pluginKey: 'plugin-office',
  displayName: 'Office',
  description: 'Office tools',
  projectionDigest: `sha256:${'a'.repeat(64)}`,
  policyReceiptDigest: `sha256:${'b'.repeat(64)}`,
  componentKey: 'office',
  componentKind: 'mcp_server',
  definitionRevisionDigest: `sha256:${'c'.repeat(64)}`,
  interfaceSchemaDigest: `sha256:${'d'.repeat(64)}`,
  operations: ['document.read', 'document.write'],
  protocol: 'mcp'
};

async function server(catalog: Parameters<typeof registerCollaborationPluginRoutes>[1]['catalog']) {
  const { default: Fastify } = await import('fastify');
  const app: FastifyInstance = Fastify({ logger: false });
  cleanup.push(() => app.close());
  registerCollaborationPluginRoutes(app, {
    catalog,
    workspaceId: 'workspace-1',
    resolveActor: () => ({ tenantId: 'tenant-1', userId: 'user-1' })
  });
  return app;
}

describe('collaboration plugin catalog route', () => {
  it('is registered by the API composition root on the canonical and frontend paths', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const url of ['/api/v1/collaboration-plugins', '/api/runtime/v1/collaboration-plugins']) {
      const response = await built.app.inject({ url });
      expect(response.statusCode).toBe(401);
    }
  });

  it('projects live plugin facts to the unchanged frontend contract on both paths', async () => {
    const audiences: PluginAudience[] = [];
    const app = await server({
      async listPlugins(audience, limit) {
        audiences.push(audience);
        expect(limit).toBe(200);
        return [VIEW];
      }
    });
    for (const url of ['/api/v1/collaboration-plugins', '/api/runtime/v1/collaboration-plugins']) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        items: [
          expect.objectContaining({
            id: 'plugin-office',
            installationHandle: 'inst-1',
            packageKey: 'keeco.office',
            pluginKey: 'plugin-office',
            contract: 'plugin.invoke',
            category: 'tool',
            name: 'Office',
            availability: 'ready',
            configurationStatus: 'not_required',
            configurationRevision: VIEW.projectionDigest,
            selectable: true,
            abilities: [
              { id: 'document.read', kind: 'tool', effect: 'external' },
              { id: 'document.write', kind: 'tool', effect: 'external' }
            ]
          })
        ]
      });
    }
    expect(audiences).toEqual([
      {
        tenantId: 'tenant-1',
        userId: 'user-1',
        workspaceIds: ['workspace-1'],
        includeAllScopes: false
      },
      {
        tenantId: 'tenant-1',
        userId: 'user-1',
        workspaceIds: ['workspace-1'],
        includeAllScopes: false
      }
    ]);
  });

  it('fails closed when the live catalog is not composed', async () => {
    const app = await server(null);
    const response = await app.inject({ url: '/api/v1/collaboration-plugins' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { code: 'collaboration_plugin_catalog_unavailable' }
    });
  });

  it('reports a failed live projection as unavailable instead of an empty plugin list', async () => {
    const app = await server({
      async listPlugins() {
        throw new Error('private provider failure');
      }
    });
    for (const url of ['/api/v1/collaboration-plugins', '/api/runtime/v1/collaboration-plugins']) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        error: { code: 'collaboration_plugin_catalog_unavailable' }
      });
      expect(response.body).not.toContain('private provider failure');
      expect(response.body).not.toContain('"items"');
    }
  });
});
