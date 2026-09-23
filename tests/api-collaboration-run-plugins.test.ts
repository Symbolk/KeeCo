import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import type { CollaborationService, OuterRunRecord } from '@keeco/collaboration';
import {
  registerCollaborationRunPluginRoutes,
  type CollaborationRunPluginRouteOptions
} from '../apps/api/src/collaboration-run-plugins.js';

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
  overrides: Partial<CollaborationRunPluginRouteOptions> = {},
  memberStatus: 'active' | 'invited' = 'active'
): Promise<ReturnType<typeof Fastify>> {
  const app = Fastify({ logger: false });
  apps.push(app);
  const service = {
    getCollaboration: async (id: string) =>
      id === 'collaboration-1'
        ? {
            id,
            tenantId: 'tenant-1',
            workspaceId: 'workspace-1'
          }
        : null,
    getOuterRun: async (id: string) => (id === 'run-1' ? outerRun() : null),
    membership: async (_collaborationId: string, _kind: 'human', userId: string) =>
      userId === 'user-1' ? { id: 'participant-1', status: memberStatus } : null
  } as unknown as Pick<CollaborationService, 'getCollaboration' | 'getOuterRun' | 'membership'>;
  registerCollaborationRunPluginRoutes(app, {
    service,
    ledger: { getRun: async (id) => (id === 'inner-1' ? innerRun() : null) },
    workspaceId: 'workspace-1',
    resolveActor: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
    ...overrides
  });
  await app.ready();
  return app;
}

describe('collaboration run plugin projection', () => {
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

  it('hides sealed plugins and revision state from invited participants', async () => {
    const app = await build({}, 'invited');
    const read = await app.inject({
      method: 'GET',
      url: '/api/v1/collaboration-runs/plugins?collaborationId=collaboration-1&runId=run-1'
    });
    const revise = await app.inject({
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

    expect(read.statusCode).toBe(404);
    expect(read.json().error.code).toBe('collaboration_run_not_found');
    expect(revise.statusCode).toBe(404);
    expect(revise.json().error.code).toBe('collaboration_run_not_found');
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
