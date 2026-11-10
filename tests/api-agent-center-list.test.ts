import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import {
  AgentPlatformError,
  type AgentAuthoringService,
  type AgentLifecycleService
} from '@keeco/agent-platform';
import { registerAgentCenterRoutes } from '../apps/api/src/agent-center.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';

const appInstances: ReturnType<typeof Fastify>[] = [];
afterEach(async () => {
  for (const app of appInstances.splice(0)) await app.close();
});

describe('legacy Agent catalog projection', () => {
  it('lists only live installed pins with the frontend enabled status', async () => {
    const now = new Date('2026-09-23T00:00:00.000Z');
    const agents = ['installed', 'other-owner', 'draft', 'revoked', 'removed'].map((id) => ({
      id,
      tenantId: 'tenant-1',
      name: id,
      createdBy: id === 'other-owner' ? 'user-2' : 'user-1',
      createdAt: now,
      updatedAt: now
    }));
    const service = {
      listAgents: vi.fn().mockResolvedValue(agents)
    } as unknown as AgentAuthoringService;
    const lifecycle = {
      listInstallations: vi.fn().mockResolvedValue(
        ['installed', 'other-owner', 'revoked', 'removed'].map((agentId) => ({
          agentId,
          status: agentId === 'removed' ? 'uninstalled' : 'installed'
        }))
      ),
      resolveInstalledConfig: vi
        .fn()
        .mockImplementation(async ({ agentId }: { agentId: string }) => {
          if (agentId === 'revoked')
            throw new AgentPlatformError('agent_release_revoked', 'release revoked');
          return {
            canonicalSpec: {
              metadata: { name: agentId, description: '已发布的公开介绍', tags: ['文档'] },
              dependencyRequirements: [
                { id: 'office', kind: 'plugin' },
                { id: 'document-review', kind: 'skill' }
              ],
              instructions: { system: 'private-system-instruction' },
              graph: { nodes: [{ config: { secret: 'private-node-configuration' } }] }
            }
          };
        })
    } as unknown as AgentLifecycleService;
    const app = Fastify({ logger: false });
    appInstances.push(app);
    app.decorateRequest('sessionPrincipal', null);
    app.addHook('onRequest', async (request) => {
      if (request.headers['x-test-principal'] === 'yes') {
        request.sessionPrincipal = {
          user: { tenantId: 'tenant-1', id: 'user-1' }
        } as unknown as SessionPrincipal;
      }
    });
    registerAgentCenterRoutes(app, { service, lifecycle });
    await app.ready();

    const unauthenticated = await app.inject({ url: '/api/self/v1/agent-center/agents' });
    expect(unauthenticated.statusCode).toBe(401);

    for (const path of [
      '/api/self/v1/agent-center/agents',
      '/api/self/v1/agent-center/agents/mine',
      '/api/self/v1/agent-center/agents/discover'
    ]) {
      const response = await app.inject({
        url: path,
        headers: { 'x-test-principal': 'yes' }
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        total: 2,
        data: [
          { id: 'installed', name: 'installed', status: 'enabled' },
          { id: 'other-owner', name: 'other-owner', status: 'enabled' }
        ]
      });
      expect(response.json().data[0]).toMatchObject({
        description: '已发布的公开介绍',
        tags: ['文档'],
        availablePlugins: ['office'],
        availableSkills: ['document-review']
      });
      expect(response.body).not.toContain('private-system-instruction');
      expect(response.body).not.toContain('private-node-configuration');
      expect(response.json().data[0]).not.toHaveProperty('favorite');
    }
    expect(lifecycle.resolveInstalledConfig).not.toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      agentId: 'removed'
    });

    const obsoleteFavorite = await app.inject({
      method: 'POST',
      url: '/api/self/v1/agent-center/agents/favorite/update?id=installed',
      headers: { 'x-test-principal': 'yes' },
      payload: { favorite: true }
    });
    expect(obsoleteFavorite.statusCode).toBe(404);
  });
});
