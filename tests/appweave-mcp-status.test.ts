import Fastify from 'fastify';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { createAppweaveMcpService } from '../packages/plugins/src/modules/appweave-mcp/host/service.js';

it('reports the current package approval after an installed package upgrade', async () => {
  const app = Fastify();
  const options = {
    logger: app.log,
    config: configSchema.parse({
      personal: { dataRoot: resolve('.local/isolated-appweave-status') }
    }),
    service: () => ({
      listInstallations: async () => [
        {
          installation: { id: 'installation' },
          revision: { packageKey: 'appweave-mcp', digest: 'current' }
        }
      ]
    }),
    localMcp: () => ({
      store: {
        transact: async (_tenant: string, read: (state: unknown) => unknown) =>
          read({
            approvals: [
              {
                id: 'old',
                installationId: 'installation',
                componentId: 'mcp:service',
                packageDigest: 'old',
                revision: 1,
                status: 'approved'
              },
              {
                id: 'new',
                installationId: 'installation',
                componentId: 'mcp:service',
                packageDigest: 'current',
                revision: 1,
                status: 'approved'
              }
            ],
            bindings: [
              { approvalId: 'new', approvalRevision: 1, state: 'ready', tools: Array(26).fill({}) }
            ]
          })
      }
    })
  } as unknown as Parameters<typeof createAppweaveMcpService>[0];
  const service = createAppweaveMcpService(options);
  vi.spyOn(service.supervisor, 'status').mockReturnValue({
    'tracer-webapp': 'healthy',
    'context-model': 'healthy',
    'tracer-db': 'healthy',
    'build-orchestrator': 'healthy'
  });
  try {
    expect(
      await service.server.status({ tenantId: 'tenant', subjectId: 'user', subjectKind: 'user' })
    ).toMatchObject({ state: 'running', connection: { tools: 26 } });
  } finally {
    await app.close();
  }
});
