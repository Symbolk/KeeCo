import Fastify from 'fastify';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import type { OuterRunRecord } from './helpers/retired-collaboration/index.js';
import type { CollaborationCompat } from './helpers/retired-api/collaboration-compat.js';
import {
  registerCollaborationRunPluginRoutes,
  type CollaborationRunPluginRouteOptions
} from './helpers/retired-api/collaboration-run-plugins.js';

const apps: ReturnType<typeof Fastify>[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

function outerRun(): OuterRunRecord {
  return {
    id: 'run-1',
    collaborationId: 'collaboration-1',
    tenantId: 'tenant-1',
    workspaceId: 'workspace-1',
    requestKey: 'request-1',
    requestDigest: 'digest-1',
    principal: null,
    status: 'running',
    attemptCount: 1,
    maxAttempts: 2,
    prompt: 'Use the bound plugin.',
    innerRunId: 'inner-1',
    continuationRunId: null,
    branches: [
      {
        agentId: 'research-agent',
        innerRunId: 'inner-1',
        status: 'running',
        tools: ['builtin.clock', 'plugin.acme.search'],
        binding: null,
        output: null
      }
    ],
    failure: null,
    waiting: null,
    version: 3,
    createdAt: new Date('2026-09-23T00:00:00.000Z'),
    updatedAt: new Date('2026-09-23T00:00:01.000Z')
  };
}

function innerRun(): RunRecord {
  return {
    id: 'inner-1',
    tenantId: 'tenant-1',
    workspaceId: 'workspace-1',
    leaseGeneration: 2,
    binding: {
      closureDigest: 'sha256:closure',
      tools: [
        {
          capability: 'plugin.acme.search',
          capabilityVersion: '1.0.0',
          operations: ['search', 'fetch'],
          plugin: {
            installationId: 'installation-1',
            installationControlVersion: 4,
            packageKey: 'acme.search',
            packageVersion: 'sha256:package',
            packageDigest: 'sha256:package',
            provider: {
              definitionRevisionDigest: 'sha256:definition',
              providerRevisionId: 'provider-revision-1',
              providerRevisionDigest: 'sha256:provider',
              kind: 'package',
              protocol: 'mcp',
              sourceId: 'installation-1',
              sourceRevisionId: 'component-1',
              sourceRevisionDigest: 'sha256:source',
              interfaceSchemaDigest: 'sha256:interface',
              policyDigest: 'sha256:policy'
            }
          }
        }
      ]
    }
  } as unknown as RunRecord;
}

async function build(
  overrides: Partial<CollaborationRunPluginRouteOptions> = {}
): Promise<ReturnType<typeof Fastify>> {
  const app = Fastify({ logger: false });
  apps.push(app);
  // US11 slice (b): the route reads only the compat translation surface —
  // resolve/membershipOf/envelope/runRecord — never a CollaborationService.
  const compat = {
    resolve: async (tenantId: string, id: string) =>
      id === 'collaboration-1' && tenantId === 'tenant-1'
        ? { disposition: 'translated', sessionId: 'session-1' }
        : null,
    membershipOf: async (_resolved: unknown, _kind: 'human', userId: string) =>
      userId === 'user-1'
        ? { principalType: 'human', principalId: userId, role: 'owner', status: 'active' }
        : null,
    envelope: () => ({
      collaborationId: 'collaboration-1',
      tenantId: 'tenant-1',
      workspaceId: 'workspace-1'
    }),
    runRecord: async (_resolved: unknown, runId: string) => (runId === 'run-1' ? outerRun() : null)
  } as unknown as CollaborationCompat;
  registerCollaborationRunPluginRoutes(app, {
    compat: () => compat,
    ledger: { getRun: async (id) => (id === 'inner-1' ? innerRun() : null) },
    workspaceId: 'workspace-1',
    resolveActor: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
    ...overrides
  });
  await app.ready();
  return app;
}

describe('collaboration run plugin projection', () => {
  it('shows current Cordis plugins separately from the immutable child closure and retains membership isolation', async () => {
    const documents = bundledPluginCatalog([
      { id: 'keeco-account-identity', name: '@keeco/identity', active: true },
      { id: 'keeco-office', name: '@keeco/plugins/builtin/office', active: true }
    ]);
    const app = await build({ cordis: async () => documents, catalog: null });
    const response = await app.inject({
      url: '/api/self/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
    });
    expect(response.statusCode).toBe(200);
    expect(
      response.json().currentPlugins.map((item: { cordisIdentity: string }) => item.cordisIdentity)
    ).toEqual(['cordis:bundled:identity', 'cordis:bundled:office']);
    expect(response.json().groups[0].catalog.items).toEqual([]); // Legacy MCP pin is history, not a Cordis entry.
    expect(response.json().groups[0].catalog.availableItems).toHaveLength(2);
    expect(response.json().groups[0].catalog.canRevise).toBe(false);
    expect(
      response
        .json()
        .groups[0].catalog.availableItems.every((item: { selectable: boolean }) => !item.selectable)
    ).toBe(true);
    const hidden = await build({
      cordis: async () => {
        throw new Error('Must not read foreign inventory');
      },
      resolveActor: () => ({ tenantId: 'foreign', userId: 'user-1' })
    });
    expect(
      (
        await hidden.inject({
          url: '/api/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
        })
      ).statusCode
    ).toBe(404);
  });

  it('projects exact sealed child plugins without exposing the child run id', async () => {
    const app = await build();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      collaborationId: 'collaboration-1',
      runId: 'run-1',
      preparing: false,
      selectedPluginIds: ['acme.search'],
      groups: [
        {
          stepId: 'research-agent',
          agentName: 'research-agent',
          catalog: {
            revision: 3,
            revisionToken: 'sha256:closure',
            items: [
              expect.objectContaining({
                id: 'acme.search',
                installationHandle: 'installation-1',
                pluginKey: 'acme.search',
                availability: 'unavailable',
                configurationStatus: 'not_required',
                selectable: false,
                removable: false,
                abilities: [
                  { id: 'fetch', kind: 'tool', effect: 'external' },
                  { id: 'search', kind: 'tool', effect: 'external' }
                ]
              })
            ],
            availableItems: [],
            canRevise: false
          }
        }
      ]
    });
    expect(response.body).not.toContain('inner-1');
  });

  it('keeps the self path as a thin alias and hides runs from non-members', async () => {
    const app = await build({
      resolveActor: () => ({ tenantId: 'tenant-1', userId: 'outsider' })
    });
    const response = await app.inject({
      method: 'GET',
      url: '/api/self/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: 'collaboration_run_not_found',
        message: 'Collaboration run not found.',
        requestId: expect.any(String)
      }
    });
  });

  it('rejects post-start mutation because the execution closure is immutable', async () => {
    const app = await build();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/collaboration-runs/plugins/revisions',
      payload: {
        collaborationId: 'collaboration-1',
        runId: 'run-1',
        stepId: 'research-agent',
        expectedRevision: 3,
        revisionToken: 'sha256:closure',
        attachPluginIds: [],
        detachPluginIds: ['acme.search']
      }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: 'collaboration_plugin_revision_immutable',
        message: expect.any(String),
        requestId: expect.any(String)
      }
    });
  });

  it('does not turn a missing sealed child execution into an empty plugin list', async () => {
    const app = await build({ ledger: { getRun: async () => null } });
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: {
        code: 'collaboration_plugin_projection_unavailable',
        message: expect.any(String),
        requestId: expect.any(String)
      }
    });
  });
});
