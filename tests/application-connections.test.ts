import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { AppInstallation, AppOwner, AppConnectionBinding } from '@keeco/contracts';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  type ApplicationConnectionObservation
} from '@keeco/app-store';
import { registerApplicationRoutes } from '../apps/api/src/applications.js';

// Protocol/storage tests: this authority exposes no network or executable adapter.
describe('app.yaml connection bindings', () => {
  const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const other: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const target = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
  let directory: string,
    db: SqliteDatabase,
    service: ApplicationService,
    record: AppInstallation,
    app: FastifyInstance;
  let actor: AppOwner, observation: ApplicationConnectionObservation | null;
  let detach: () => void;
  let prepared: number, disposed: number;
  const open = async () => {
    db = await SqliteDatabase.open(join(directory, 'apps.sqlite'));
    const catalog = await SqliteAppCatalog.open(db);
    service = new ApplicationService(
      catalog,
      [
        {
          files: [
            {
              path: 'app.yaml',
              base64: (
                await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url))
              ).toString('base64')
            }
          ]
        }
      ],
      await SqliteAppInstallations.open(db, catalog)
    );
    detach = service.attachConnectionAuthority('fixture-mcp', 'mcp', {
      async inspect({ installation, binding }) {
        return installation.owner.id === owner.id &&
          binding.authority.reference === 'approved-connection'
          ? observation
          : null;
      }
    });
  };
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-app-connections-'));
    actor = owner;
    observation = { state: 'connected', revision: 'approved-revision' };
    prepared = disposed = 0;
    await open();
    const [detail] = await service.initialize(owner);
    record = await service.requestInstallation(owner, target, {
      requestKey: 'connection-tests',
      appId: detail!.app.id,
      versionId: detail!.version.id,
      configuration: {}
    });
    app = Fastify();
    registerApplicationRoutes(app, {
      service: () => service,
      principal: () => actor,
      target: async () => target
    });
  });
  afterEach(async () => {
    await app.close();
    await service.dispose();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const input = (revision = record.controlRevision): AppConnectionBinding => ({
    expectedRevision: revision,
    key: 'knowledge-service',
    authority: { service: 'fixture-mcp', reference: 'approved-connection' },
    configuration: {}
  });
  const path = () => `/api/v1/applications/installations/${record.id}/connections`;
  const mount = (wait?: () => Promise<void>) =>
    service.attachHost({
      target,
      driver: () => ({
        async prepare({ connections }) {
          expect(connections).toHaveLength(1);
          expect(connections[0]?.authority.reference).toBe('approved-connection');
          prepared++;
          await wait?.();
          return {
            exports: [
              {
                name: 'search',
                title: 'Search',
                description: 'Connection protocol fixture',
                kind: 'resource',
                availability: { state: 'authorization-required', reason: 'Requires a call grant.' }
              }
            ],
            verify: async () => {},
            dispose: async () => {
              disposed++;
            }
          };
        }
      })
    });

  it('validates references against app.yaml and the registered authority before persisting', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: { ...input(), state: 'connected' }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: { ...input(), authority: { ...input().authority, revision: 'self-approved' } }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: { ...input(), configuration: { apiKey: 'not-a-connection-setting' } }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: { ...input(), key: 'undeclared' }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: {
            ...input(),
            authority: { service: 'unknown', reference: 'approved-connection' }
          }
        })
      ).statusCode
    ).toBe(503);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path(),
          payload: {
            ...input(),
            authority: { service: 'fixture-mcp', reference: 'foreign-connection' }
          }
        })
      ).statusCode
    ).toBe(403);
    expect(await service.installations.connections.list(owner, record.id)).toEqual([]);
    expect(await service.installations.get(owner, record.id)).toEqual(record);
  });
  it('persists owned references across restart and rejects foreign reads and stale updates', async () => {
    const response = await app.inject({ method: 'POST', url: path(), payload: input() });
    expect(response.statusCode, response.body).toBe(200);
    const next = response.json();
    const [binding] = await service.connectionBindings(owner, record.id);
    expect(binding).toMatchObject({
      key: 'knowledge-service',
      adapter: 'mcp',
      authority: { revision: 'approved-revision' },
      state: 'connected',
      revision: 1
    });
    expect(next.connectionIds).toEqual([binding!.id]);
    expect(next.controlRevision).toBe(record.controlRevision + 1);
    expect((await app.inject({ method: 'POST', url: path(), payload: input() })).statusCode).toBe(
      409
    );
    actor = other;
    expect(
      (await app.inject({ url: `/api/v1/applications/installations/${record.id}/capabilities` }))
        .statusCode
    ).toBe(404);
    expect((await app.inject({ url: path() })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: path(), payload: input(next.controlRevision) }))
        .statusCode
    ).toBe(404);
    actor = owner;
    await service.dispose();
    await db.close();
    await open();
    expect(await service.connectionBindings(owner, record.id)).toEqual([binding]);
    const removed = await app.inject({
      method: 'POST',
      url: path() + '/remove',
      payload: { key: 'knowledge-service', expectedRevision: next.controlRevision }
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json().connectionIds).toEqual([]);
    expect(await service.connectionBindings(owner, record.id)).toEqual([]);
    expect(observation?.state).toBe('connected');
  });
  it('requires live connections before loading and invalidates the runtime on authority revision change', async () => {
    mount();
    const missing = await service.reconcileInstallation(owner, record.id);
    expect(missing.failure?.code).toBe('connection-required');
    expect(prepared).toBe(0);
    const ready = await service.bindConnection(owner, record.id, input(missing.controlRevision));
    expect(ready.observedState).toBe('ready');
    expect(prepared).toBe(1);
    expect(
      (await service.admitted(owner, 'example.knowledge'))?.revision.capabilities
    ).toHaveLength(1);
    observation = { state: 'connected', revision: 'changed-approval' };
    expect((await service.connectionBindings(owner, record.id))[0]?.state).toBe('expired');
    await service.heartbeat();
    expect(await service.admitted(owner, 'example.knowledge')).toBeNull();
    expect(disposed).toBe(1);
    const failed = (await service.installations.get(owner, record.id))!;
    const rebound = await service.bindConnection(owner, record.id, input(failed.controlRevision));
    expect(rebound.observedState).toBe('ready');
    expect(prepared).toBe(2);
    observation = null;
    expect((await service.connectionBindings(owner, record.id))[0]?.state).toBe('revoked');
    await service.heartbeat();
    expect(await service.admitted(owner, 'example.knowledge')).toBeNull();
    expect(disposed).toBe(2);
  });
  it('does not revive a loading component after its connection is unbound', async () => {
    const bound = await service.bindConnection(owner, record.id, input());
    let enter!: () => void, resume!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const released = new Promise<void>((resolve) => {
      resume = resolve;
    });
    mount(async () => {
      enter();
      await released;
    });
    const pending = service.reconcileInstallation(owner, record.id);
    const failed = pending.catch((error: unknown) => error);
    await entered;
    try {
      const preparing = (await service.installations.get(owner, record.id))!;
      expect(preparing.controlRevision).toBeGreaterThan(bound.controlRevision);
      await service.installations.connections.remove(
        owner,
        record.id,
        'knowledge-service',
        preparing.controlRevision
      );
    } finally {
      resume();
    }
    await failed;
    expect((await service.installations.get(owner, record.id))?.effective).toBeNull();
    expect(disposed).toBe(1);
  });
  it('uninstall releases handles and app bindings while retaining the shared connection', async () => {
    mount();
    const ready = await service.bindConnection(owner, record.id, input());
    const removed = await service.controlInstallation(owner, record.id, {
      expectedRevision: ready.controlRevision,
      action: 'uninstall'
    });
    expect(removed.desiredState).toBe('uninstalled');
    expect(removed.connectionIds).toEqual([]);
    expect(await service.installations.connections.list(owner, record.id)).toEqual([]);
    expect(disposed).toBe(1);
    expect(observation).toEqual({ state: 'connected', revision: 'approved-revision' });
  });
  it('withdraws connection availability when its authority service is unloaded', async () => {
    await service.bindConnection(owner, record.id, input());
    detach();
    expect((await service.connectionBindings(owner, record.id))[0]?.state).toBe('failed');
  });
});
