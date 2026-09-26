import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  CollaborationWorkProtocol,
  CollaborationWorkService,
  InMemoryCollaborationStore,
  PgCollaborationStore,
  type CollaborationWorkStore
} from '@keeco/collaboration';
import {
  collaborationProtocolDescriptor,
  collaborationProtocolDescriptorSchema,
  collaborationProtocolId,
  collaborationProtocolResponseSchema
} from '@keeco/contracts';
import {
  registerCollaborationWorkRoutes,
  collaborationProtocolHttpStatus
} from '../apps/api/src/collaboration-work.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';
import { workFixture } from './helpers/collaboration-work.js';
import {
  collaborationProtocolConformance,
  type CollaborationProtocolHarness
} from './helpers/collaboration-protocol-conformance.js';

for (const backend of ['memory', 'postgres'] as const) {
  const suite =
    backend === 'postgres' && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`collaboration protocol (${backend})`, () => {
    let pool: Pool | undefined;
    const schema = `protocol_work_${randomBytes(8).toString('hex')}`;
    beforeAll(async () => {
      if (backend === 'postgres') {
        const config = await loadConfig('.local/test-database.yaml');
        if (!config.database) throw new Error('PostgreSQL required');
        pool = createPool({ ...config.database, schema }, () => {});
        await migrate(pool, resolve('migrations'), schema);
      }
    });
    afterAll(async () => {
      if (pool) {
        await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
        await pool.end();
      }
    });
    for (const transport of ['in-process', 'http'] as const) {
      describe(transport, () => {
        let f: Awaited<ReturnType<typeof workFixture>>;
        let service: CollaborationWorkService;
        let protocol: CollaborationWorkProtocol;
        let app: FastifyInstance | undefined;
        let harness: CollaborationProtocolHarness;
        const mount = async () => {
          protocol = new CollaborationWorkProtocol(service);
          if (transport === 'http') {
            app = Fastify({ logger: false });
            app.decorateRequest('sessionPrincipal', null);
            // Transport fixture only; real cookie authentication is tested with buildApp separately.
            app.addHook('onRequest', async (request) => {
              const userId = request.headers['x-test-user'];
              if (typeof userId === 'string')
                request.sessionPrincipal = {
                  user: { tenantId: f.scope.tenantId, id: userId }
                } as unknown as SessionPrincipal;
            });
            registerCollaborationWorkRoutes(app, service, f.scope.workspaceId);
            await app.ready();
          }
        };
        beforeEach(async () => {
          f = await workFixture(
            pool ? new PgCollaborationStore(pool) : new InMemoryCollaborationStore()
          );
          service = f.service;
          await mount();
          harness = {
            collaborationId: f.id,
            createBody: f.createBody,
            replacementId: f.replacementId,
            send: async (user, input) => {
              if (!app) return protocol.handle(user ? f.actor(user) : null, input);
              const response = await app.inject({
                method: 'POST',
                url: '/api/v1/collaboration-protocol',
                headers: {
                  ...(user ? { 'x-test-user': user } : {}),
                  'content-type': 'application/json'
                },
                payload: JSON.stringify(input)
              });
              const parsed = collaborationProtocolResponseSchema.parse(response.json());
              expect(response.statusCode).toBe(
                parsed.ok ? 200 : collaborationProtocolHttpStatus[parsed.error.code]
              );
              return parsed;
            },
            restart: async () => {
              await app?.close();
              await service.close();
              service = new CollaborationWorkService(
                pool ? new PgCollaborationStore(pool) : f.store
              );
              await mount();
            },
            revokeProducer: async () => {
              await f.store.removeParticipant({
                collaborationId: f.id,
                principalType: 'human',
                principalId: 'producer',
                actorType: 'human',
                actorId: 'owner',
                now: new Date()
              });
            }
          };
        });
        afterEach(async () => {
          await app?.close();
          app = undefined;
          await service?.close();
        });
        collaborationProtocolConformance(() => harness);
        it('refuses commands after the owning service has closed', async () => {
          await service.close();
          expect(
            await harness.send('owner', {
              protocol: collaborationProtocolId,
              requestId: 'closed',
              offer: { versions: ['0.1'] },
              collaborationId: f.id,
              method: 'work.create',
              params: f.createBody
            })
          ).toMatchObject({ ok: false, error: { code: 'work_unavailable' } });
        });
        if (transport === 'http')
          it('publishes an authenticated descriptor and handles real HTTP JSON requests', async () => {
            const address = await app!.listen({ port: 0, host: '127.0.0.1' });
            expect((await fetch(`${address}/api/v1/collaboration-protocol`)).status).toBe(401);
            const descriptor = await fetch(`${address}/api/v1/collaboration-protocol`, {
              headers: { 'x-test-user': 'owner' }
            });
            expect(descriptor.headers.get('cache-control')).toBe('no-store');
            expect(collaborationProtocolDescriptorSchema.parse(await descriptor.json())).toEqual(
              collaborationProtocolDescriptor()
            );
            const response = await fetch(`${address}/api/v1/collaboration-protocol`, {
              method: 'POST',
              headers: { 'x-test-user': 'owner', 'content-type': 'application/json' },
              body: JSON.stringify({
                protocol: collaborationProtocolId,
                requestId: 'tcp',
                offer: { versions: ['0.1'] },
                collaborationId: f.id,
                method: 'work.list',
                params: {}
              })
            });
            expect(response.status).toBe(200);
            expect(collaborationProtocolResponseSchema.parse(await response.json())).toMatchObject({
              ok: true,
              requestId: 'tcp',
              result: { items: [] }
            });
          });
      });
    }
  });
}

it('sanitizes unknown failures and reports the cause only to the host', async () => {
  const failure = new Error('private infrastructure secret');
  const failures: unknown[] = [];
  const store: CollaborationWorkStore = {
    acceptWorkParticipation: async () => {
      throw failure;
    },
    mutateWork: async () => {
      throw failure;
    },
    readWorks: async () => {
      throw failure;
    }
  };
  const service = new CollaborationWorkService(store);
  const protocol = new CollaborationWorkProtocol(service, (cause) => {
    failures.push(cause);
  });
  const result = await protocol.handle(
    { tenantId: 't', workspaceId: 'w', userId: 'u' },
    {
      protocol: collaborationProtocolId,
      requestId: 'failure',
      offer: { versions: ['0.1'] },
      collaborationId: 'c',
      method: 'work.list',
      params: {}
    }
  );
  expect(result).toMatchObject({ ok: false, error: { code: 'work_unavailable' } });
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(failures).toEqual([failure]);
  await service.close();
});
