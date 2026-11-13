import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { Context } from '@keeco/cordis';
import type { BoundTool } from '@keeco/agent-runtime';
import { createDataApplicationHost } from '../apps/api/src/app-store-data-host.js';
import { LocalDataApplicationAuthority } from '../apps/api/src/local-data-application-authority.js';
import { applicationPermissionScope } from '../apps/api/src/application-permission-scope.js';
import {
  dataApplicationEntry,
  validateDataApplicationBinding,
  validateDataApplicationModule
} from '../apps/api/src/local-data-application-binding.js';
import { dataChatCapabilities } from '@keeco/plugins/builtin/data';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('loads app.yaml data with exact bindings, current permissions and durable installation controls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-data-store-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_data_store'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_data_store=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const ready = () => host!.runtime.context.appStore.applications.admitted(owner, 'keeco.data');
    const authority = () =>
      new LocalDataApplicationAuthority({
        applications: host!.runtime.context.appStore.applications,
        database: host!.runtime.context.sqliteDatabase,
        currentOwner: () => host!.owners.current(),
        lifetime: () => host!.runtime.context.dataApplicationHost
      });
    const actor = {
      subjectKind: 'user' as const,
      subjectId: boot.owner.userId,
      tenantId: boot.owner.tenantId
    };
    const itemId = (await host.runtime.context.appStore.applications.catalog.list(owner)).find(
      (entry) => entry.key === 'keeco.data'
    )!.id;
    const installed = (
      await host.runtime.context.appStore.applications.installations.list(owner)
    ).find((entry) => entry.appId === itemId);
    expect(installed?.observedState, JSON.stringify(installed)).toBe('ready');
    await expect.poll(async () => !!(await ready())).toBe(true);
    const rows = (await get('/api/v1/applications')).json();
    const data = rows.find((entry: { app: { key: string } }) => entry.app.key === 'keeco.data');
    const path = `/api/v1/applications/${data.app.id}/permissions`;
    const initial = await get(path);
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json().capabilities).toHaveLength(42);
    const originalPermission = initial
      .json()
      .capabilities.find((entry: { id: string }) => entry.id === 'data.sources');
    const forged = await host.app.inject({
      method: 'POST',
      url: `${path}/mode`,
      headers,
      payload: {
        capability: 'data.sources',
        mode: 'deny',
        revision: originalPermission.settingsRevision,
        definitionDigest: originalPermission.definitionDigest,
        accountId: newEntityId()
      }
    });
    expect(forged.statusCode, forged.body).toBe(400);
    expect((await get(path)).json().capabilities).toEqual(initial.json().capabilities);
    expect((await get('/api/v1/data/sources')).statusCode).toBe(200);
    const db = host.runtime.context.sqliteDatabase;
    const original = (await authority().resolve(actor))!;
    expect(original.appId).toBe(data.app.id);
    const prepared = (await ready())!;
    expect(original.installationId).toBe(prepared.installation.id);
    const capabilities = await host.runtime.context.appStore.applications.capabilities(
      owner,
      original.installationId,
      'session'
    );
    expect(capabilities).toHaveLength(42);
    // Component discovery is not executable Session admission. The unfinished
    // Data native adapter must not appear selectable in @ or /.
    const sessionCatalog = await get(
      `/api/v1/applications/installations/${original.installationId}/capabilities?usage=session`
    );
    expect(sessionCatalog.statusCode, sessionCatalog.body).toBe(200);
    expect(sessionCatalog.json()).toHaveLength(42);
    expect(
      sessionCatalog
        .json()
        .every(
          (entry: { availability: { state: string } }) => entry.availability.state === 'unavailable'
        )
    ).toBe(true);
    for (const tool of dataChatCapabilities) {
      const capability = capabilities.find((entry) => entry.key === tool.id)!;
      expect(capability.inputSchema).toEqual(tool.inputSchema);
      expect(capability.kind).toBe(tool.sideEffect === 'none' ? 'resource' : 'action');
    }
    const permissionScopes = applicationPermissionScope(
      host.runtime.context.appStore.applications,
      'keeco.data',
      'data'
    );
    const retainedScope = (await permissionScopes.current(owner.id, 'data.sources'))!;
    expect(retainedScope.installationId).toBe(original.installationId);
    const secondResponse = await host.app.inject({
      method: 'POST',
      url: '/api/v1/applications/installations',
      headers,
      payload: {
        requestKey: 'explicit-second-data-instance',
        appId: data.app.id,
        versionId: data.version.id,
        configuration: {}
      }
    });
    expect(secondResponse.statusCode, secondResponse.body).toBe(202);
    const second = secondResponse.json();
    expect(second.observedState, JSON.stringify(second.failure)).toBe('ready');
    expect(await authority().resolve(actor)).toBeNull();
    expect(await permissionScopes.current(owner.id, 'data.sources')).toBeNull();
    expect(await permissionScopes.current(owner.id, 'data.sources', retainedScope)).toEqual(
      retainedScope
    );
    const retainedGuards = await permissionScopes.predicates('data.sources', retainedScope);
    await db.withCommitGuard(retainedGuards, async () => db.query('SELECT 1'));
    await authority().assert(actor, original);
    const selected = (await authority().resolve(actor, second.id))!;
    expect(selected.installationId).toBe(second.id);
    expect(selected.appId).toBe(original.appId);
    expect(selected.revisionId).not.toBe(original.revisionId);
    const toolFor = async (installationId: string, operation: string): Promise<BoundTool> => {
      const source = (
        await host!.runtime.context.appStore.applications.resolveCapabilities(owner, installationId)
      ).find((entry) => entry.binding.exportName === operation)!;
      return {
        capability: `app.${source.capability.id}`,
        capabilityVersion: '1',
        plugin: null,
        operations: [source.binding.exportName],
        application: {
          kind: 'invocation',
          installationId,
          versionId: source.version.id,
          revisionId: source.revision.id,
          capabilityId: source.capability.id,
          componentKey: source.binding.componentKey,
          controlRevision: source.installation.controlRevision
        }
      };
    };
    const selectedTool = await toolFor(second.id, 'data.sources');
    const originalTool = await toolFor(original.installationId, 'data.sources');
    expect(await authority().resolveInvocation(actor, selectedTool)).toEqual({
      application: selected,
      operation: 'data.sources'
    });
    for (const field of ['installationId', 'versionId', 'revisionId', 'componentKey'] as const) {
      const forged = {
        ...selectedTool,
        application: { ...selectedTool.application!, [field]: newEntityId() }
      };
      await expect(authority().resolveInvocation(actor, forged)).rejects.toThrow();
    }
    await expect(
      authority().resolveInvocation(actor, { ...selectedTool, operations: ['data.read'] })
    ).rejects.toThrow('data_application_invocation_invalid');
    await expect(
      authority().resolveInvocation({ ...actor, subjectId: newEntityId() }, selectedTool)
    ).rejects.toThrow();
    const selectedScope = {
      ...retainedScope,
      installationId: selected.installationId,
      versionId: selected.versionId,
      revisionId: selected.revisionId,
      controlRevision: selected.controlRevision
    };
    expect(await permissionScopes.current(owner.id, 'data.sources', selectedScope)).toEqual(
      selectedScope
    );
    const selectedGuards = await permissionScopes.predicates('data.sources', selectedScope);
    await db.withCommitGuard(selectedGuards, async () => db.query('SELECT 1'));
    expect(
      await permissionScopes.current(owner.id, 'data.sources', {
        ...retainedScope,
        installationId: selected.installationId
      })
    ).toBeNull();
    expect(await permissionScopes.current(owner.id, 'data.unrecognized', selectedScope)).toBeNull();
    await authority().withCommit(actor, selected, async () => {
      await authority().assert(actor, selected);
      expect((await db.query('SELECT 1 AS selected')).rows).toEqual([{ selected: 1 }]);
    });
    await expect(
      authority().assert(actor, { ...original, installationId: second.id })
    ).rejects.toThrow();
    await expect(
      authority().resolve({ ...actor, subjectId: newEntityId() }, second.id)
    ).rejects.toThrow();
    const nonData = (await host.runtime.context.appStore.applications.admitted(
      owner,
      'keeco.todos'
    ))!;
    await expect(authority().resolve(actor, nonData.installation.id)).rejects.toThrow();
    // A different application is classified from its package, not a claimed name.
    const todoTool = await toolFor(nonData.installation.id, 'list');
    expect(
      await authority().resolveInvocation(actor, { ...todoTool, operations: ['data.read'] })
    ).toBeNull();
    await host.runtime.context.appStore.applications.controlInstallation(owner, second.id, {
      action: 'disable',
      expectedRevision: selected.controlRevision
    });
    expect(await authority().resolve(actor, second.id)).toBeNull();
    await expect(authority().resolveInvocation(actor, selectedTool)).rejects.toThrow();
    await expect(authority().assert(actor, selected)).rejects.toThrow();
    expect(await permissionScopes.current(owner.id, 'data.sources', selectedScope)).toBeNull();
    await expect(permissionScopes.predicates('data.sources', selectedScope)).rejects.toThrow();
    await expect(
      db.withCommitGuard(selectedGuards, async () => db.query('SELECT 1'))
    ).rejects.toThrow();
    // A still-ready default must not rescue the disabled explicitly selected instance.
    expect(await authority().resolve(actor)).toEqual(original);
    await authority().assert(actor, original);
    expect(
      (await db.query("SELECT name FROM sqlite_master WHERE name='app_store_data_scope_bindings'"))
        .rows
    ).toEqual([]);
    expect(
      await host.runtime.context.appStore.catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'data',
        '2026.11.01.1'
      )
    ).toBeNull();
    await expect(
      authority().assert({ ...actor, subjectId: newEntityId() }, original)
    ).rejects.toThrow();
    for (const field of ['appId', 'installationId', 'revisionId', 'versionId'] as const)
      await expect(
        authority().assert(actor, { ...original, [field]: newEntityId() })
      ).rejects.toThrow();
    await expect(
      validateDataApplicationBinding(authority(), actor, {
        ...dataApplicationEntry(original, ['data.sources']),
        entry: {
          id: 'retired',
          name: 'keeco-data',
          config: {
            context: {
              installationId: original.installationId,
              revisionDigest: original.artifactDigest
            }
          }
        }
      })
    ).rejects.toThrow('data_application_binding_required');
    expect(
      (
        await db.query(`SELECT i.value FROM standard_plugin_state s, json_each(s.state,'$.installations') i,
      json_each(s.state,'$.revisions') r WHERE json_extract(r.value,'$.packageId')=json_extract(i.value,'$.packageId')
      AND json_extract(r.value,'$.packageKey')='keeco-data'`)
      ).rows
    ).toEqual([]);
    const set = async (mode: 'deny' | 'allow') => {
      const permission = (await get(path))
        .json()
        .capabilities.find((value: { id: string }) => value.id === 'data.sources');
      const result = await host!.app.inject({
        method: 'POST',
        url: `${path}/mode`,
        headers,
        payload: {
          capability: 'data.sources',
          mode,
          revision: permission.settingsRevision,
          definitionDigest: permission.definitionDigest
        }
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    await set('deny');
    expect((await get('/api/v1/data/sources')).statusCode).toBe(403);
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect.poll(async () => !!(await ready())).toBe(true);
    expect((await get('/api/v1/data/sources')).statusCode).toBe(403);
    await set('allow');
    expect((await get('/api/v1/data/sources')).statusCode).toBe(200);
    const recovered = (await authority().resolve(actor))!;
    expect(recovered.installationId).toBe(original.installationId);
    expect(recovered.versionId).toBe(original.versionId);
    expect(recovered.revisionId).not.toBe(original.revisionId);
    await expect(authority().assert(actor, original)).rejects.toThrow();
    await authority().assert(actor, recovered);
    await expect(
      validateDataApplicationModule(
        authority(),
        actor,
        dataApplicationEntry(original, ['data.sources'])
      )
    ).resolves.toBeUndefined();
    // Module reconstruction does not make the old preparation executable.
    await expect(
      validateDataApplicationBinding(
        authority(),
        actor,
        dataApplicationEntry(original, ['data.sources'])
      )
    ).rejects.toThrow();
    expect(await authority().resolveHistorical(actor, original)).toEqual(recovered);
    expect(await authority().resolveInvocation(actor, originalTool)).toEqual({
      application: recovered,
      operation: 'data.sources'
    });
    for (const field of ['appId', 'installationId', 'revisionId', 'versionId'] as const)
      await expect(
        authority().resolveHistorical(actor, { ...original, [field]: newEntityId() })
      ).rejects.toThrow();
    await expect(
      authority().resolveHistorical(actor, {
        ...original,
        artifactDigest: `sha256:${'f'.repeat(64)}`
      })
    ).rejects.toThrow();
    await expect(
      authority().resolveHistorical(actor, {
        ...original,
        controlRevision: original.controlRevision + 1
      })
    ).rejects.toThrow();
    await expect(
      authority().resolveHistorical({ ...actor, subjectId: newEntityId() }, original)
    ).rejects.toThrow();
    const applications = host.runtime.context.appStore.applications;
    await host.runtime.context.sqliteDatabase.query(
      'CREATE TABLE data_authority_probe (value TEXT)'
    );
    const scoped = authority();
    const activeDatabase = host.runtime.context.sqliteDatabase;
    let releaseDetached!: () => void;
    const detachedGate = new Promise<void>((resolve) => {
      releaseDetached = resolve;
    });
    let detached!: Promise<unknown>;
    await scoped.withCommit(actor, recovered, async () => {
      await expect(
        scoped.assert({ ...actor, subjectId: newEntityId() }, recovered)
      ).rejects.toThrow();
      await scoped.withCommit(actor, recovered, async () => {
        detached = detachedGate.then(() =>
          activeDatabase.query("INSERT INTO data_authority_probe VALUES ('expired inner scope')")
        );
      });
      const rejectedDetached = expect(detached).rejects.toThrow();
      releaseDetached();
      await rejectedDetached;
    });
    expect((await activeDatabase.query('SELECT * FROM data_authority_probe')).rows).toEqual([]);
    let entered!: () => void;
    let resume!: () => void;
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const write = authority().withCommit(actor, recovered, async () => {
      entered();
      await paused;
      await host!.runtime.context.sqliteDatabase.query(
        "INSERT INTO data_authority_probe VALUES ('must not commit')"
      );
    });
    const rejected = expect(write).rejects.toThrow();
    await inside;
    await applications.controlInstallation(owner, recovered.installationId, {
      action: 'disable',
      expectedRevision: recovered.controlRevision
    });
    resume();
    await rejected;
    expect(
      (await host.runtime.context.sqliteDatabase.query('SELECT * FROM data_authority_probe')).rows
    ).toEqual([]);
    expect(await ready()).toBeNull();
    await expect(authority().resolveHistorical(actor, original)).rejects.toThrow();
    const unavailable = await get('/api/v1/data/sources');
    expect(unavailable.statusCode, unavailable.body).toBe(409);
    expect(unavailable.json().error.code).toBe('data_application_unavailable');
    await host.close();
    host = await startPersonalLocal(config, options);
    expect(await ready()).toBeNull();
    const disabled = (await host.runtime.context.appStore.applications.installations.get(
      owner,
      recovered.installationId
    ))!;
    expect(disabled.desiredState).toBe('disabled');
    await host.runtime.context.appStore.applications.controlInstallation(owner, disabled.id, {
      action: 'enable',
      expectedRevision: disabled.controlRevision
    });
    expect(await ready()).toBeTruthy();
    await expect(authority().assert(actor, recovered)).rejects.toThrow();
    expect((await get('/api/v1/data/sources')).statusCode).toBe(200);
    // Isolate the real Cordis exposure of the same business service, so disposing
    // it does not close SQLite or invalidate the application's durable records.
    const lifetimeContext = new Context();
    const lifetimeFiber = lifetimeContext.plugin(
      createDataApplicationHost(host.runtime.context.dataApplicationHost.service)
    );
    await lifetimeFiber;
    const lastAuthority = new LocalDataApplicationAuthority({
      applications: host.runtime.context.appStore.applications,
      database: host.runtime.context.sqliteDatabase,
      currentOwner: () => host!.owners.current(),
      lifetime: () => lifetimeContext.dataApplicationHost
    });
    const lastBinding = (await lastAuthority.resolve(actor))!;
    const lastDatabase = host.runtime.context.sqliteDatabase;
    let beginClose!: () => void;
    let resumeClose!: () => void;
    const closingInside = new Promise<void>((resolve) => {
      beginClose = resolve;
    });
    const closingGate = new Promise<void>((resolve) => {
      resumeClose = resolve;
    });
    const closingWrite = lastAuthority.withCommit(actor, lastBinding, async () => {
      beginClose();
      await closingGate;
      await lastDatabase.query("INSERT INTO data_authority_probe VALUES ('disposed Cordis host')");
    });
    const closingRejected = expect(closingWrite).rejects.toThrow();
    await closingInside;
    await lifetimeFiber.dispose();
    resumeClose();
    await closingRejected;
    expect((await lastDatabase.query('SELECT * FROM data_authority_probe')).rows).toEqual([]);
    expect(await ready()).toBeTruthy();
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 60000);
