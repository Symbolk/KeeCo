import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import type { AppDefinition, AppOwner } from '@keeco/contracts';
import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  applicationCapabilityDeclaredForSession,
  discoveredApplicationCapabilityKey,
  parseAppDefinitionYaml,
  serializeAppDefinitionYaml
} from '@keeco/app-store';
import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';
import { registerApplicationRoutes } from '../apps/api/src/applications.js';
import {
  SessionService,
  SessionItemProjection,
  SqliteSessionStore,
  SqliteSessionAdmission,
  InMemorySessionStore,
  InMemorySessionAdmission,
  createMemorySessionCore
} from '@keeco/session';
import { allowedSessionApplication } from './helpers/session-application.js';

// Actual package intake, SQLite, preparation and HTTP. The deterministic host
// exports exercise declaration/binding semantics only; no model or tool runs.
let directory: string, db: SqliteDatabase, service: ApplicationService, http: FastifyInstance;
const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
const target = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
const principal: ExecutionPrincipal = {
  tenantId: newEntityId(),
  workspaceId: newEntityId(),
  subject: { kind: 'user', id: owner.id },
  source: 'http-session',
  delegatedBy: null
};
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'keeco-session-entrypoints-'));
  db = await SqliteDatabase.open(join(directory, 'apps.sqlite'));
  http = Fastify();
});
afterEach(async () => {
  await http.close();
  await service?.dispose();
  await db.close();
  await rm(directory, { recursive: true, force: true });
});

async function fixture(mode: 'selected' | 'none' | 'discover' = 'selected') {
  const definition = parseAppDefinitionYaml(
    await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url), 'utf8')
  );
  definition.components = [{ key: 'host', driver: 'host', service: 'fixture.exports' }];
  definition.requirements.connections = [];
  definition.capabilities = [
    ...['visible', 'hidden'].map((key) => ({
      key,
      kind: 'action' as const,
      title: key,
      description: key,
      implementation: { component: 'host', export: key },
      permissionKeys: []
    })),
    {
      key: 'session-dynamic',
      kind: 'discovery',
      component: 'host',
      exports:
        mode === 'discover' ? { mode: 'discover' } : { mode: 'allowlist', names: ['visible'] }
    },
    {
      key: 'other-dynamic',
      kind: 'discovery',
      component: 'host',
      exports: { mode: 'allowlist', names: ['visible', 'hidden'] }
    }
  ];
  definition.entrypoints =
    mode === 'none'
      ? [
          {
            key: 'settings',
            action: 'configure',
            title: 'Settings',
            target: { kind: 'application' }
          }
        ]
      : [
          { key: 'session', action: 'use-in-session', title: 'Use', capabilityKeys: ['visible'] },
          {
            key: 'session-more',
            action: 'use-in-session',
            title: 'More',
            capabilityKeys: ['session-dynamic']
          },
          { key: 'run-hidden', action: 'run', title: 'Run', capabilityKey: 'hidden' }
        ];
  const catalog = await SqliteAppCatalog.open(db);
  service = new ApplicationService(
    catalog,
    [
      {
        files: [
          {
            path: 'app.yaml',
            base64: Buffer.from(serializeAppDefinitionYaml(definition)).toString('base64')
          }
        ]
      }
    ],
    await SqliteAppInstallations.open(db, catalog)
  );
  service.attachHost({
    target,
    admit: async () => {},
    driver: () => ({
      prepare: async () => ({
        exports: ['visible', 'hidden'].map((name) => ({
          name,
          kind: 'action' as const,
          title: name,
          description: name,
          inputSchema: { type: 'object' },
          availability: { state: 'available' as const }
        })),
        verify: async () => {},
        dispose: async () => {}
      })
    })
  });
  const [detail] = await service.initialize(owner);
  const installation = await service.requestInstallation(owner, target, {
    appId: detail!.app.id,
    versionId: detail!.version.id,
    requestKey: 'entrypoints',
    configuration: {}
  });
  expect(installation.observedState).toBe('ready');
  const authorize = vi.fn(async () => true);
  const authority = new ApplicationSessionAuthority({
    applications: service,
    owner: async () => owner,
    authorize
  });
  registerApplicationRoutes(http, {
    service: () => service,
    principal: () => owner,
    target: async () => target
  });
  return { definition, installation, authority, authorize };
}

it('keeps application revocation inside host callback commit predicates', async () => {
  const f = await fixture();
  const capabilities = await service.capabilities(owner, f.installation.id, 'session');
  const tools = await f.authority.resolve(principal, [
    {
      installationId: f.installation.id,
      revisionId: f.installation.effective!.revisionId,
      capabilityIds: [capabilities[0]!.id]
    }
  ]);
  const guards = await f.authority.commitGuards(principal, tools);
  await db.query('CREATE TABLE host_callback_probe (value TEXT)');
  await db.withCommitGuard(guards, () =>
    db.query("INSERT INTO host_callback_probe VALUES ('allowed')")
  );
  await service.controlInstallation(owner, f.installation.id, {
    action: 'disable',
    expectedRevision: f.installation.controlRevision
  });
  await expect(
    db.withCommitGuard(guards, () => db.query("INSERT INTO host_callback_probe VALUES ('revoked')"))
  ).rejects.toThrow();
  expect((await db.query('SELECT value FROM host_callback_probe')).rows).toEqual([
    { value: 'allowed' }
  ]);
  await expect(f.authority.commitGuards(principal, tools)).rejects.toThrow();
});

it('refreshes draft references after preparation without granting access or rebinding accepted tasks', async () => {
  const f = await fixture();
  const available = await service.capabilities(owner, f.installation.id, 'session');
  const selection = {
    installationId: f.installation.id,
    revisionId: f.installation.effective!.revisionId,
    capabilityIds: [available[0]!.id]
  };
  const updated = await service.configureInstallation(
    owner,
    f.installation.id,
    f.installation.controlRevision,
    {}
  );
  expect(updated.effective!.revisionId).not.toBe(selection.revisionId);
  const response = await http.inject({
    method: 'POST',
    url: '/api/v1/applications/session-selections/refresh',
    payload: selection
  });
  expect(response.statusCode).toBe(200);
  const refreshed = response.json();
  expect(refreshed.installationId).toBe(selection.installationId);
  expect(refreshed.revisionId).toBe(updated.effective!.revisionId);
  expect(refreshed.capabilityIds).toHaveLength(1);
  const resolved = await service.resolveCapability(
    owner,
    refreshed.installationId,
    refreshed.revisionId,
    refreshed.capabilityIds[0]
  );
  expect(resolved?.capability.key).toBe(available[0]!.key);
  expect(
    await service.resolveCapability(
      owner,
      selection.installationId,
      selection.revisionId,
      selection.capabilityIds[0]!
    )
  ).toBeNull();
  expect(f.authorize).not.toHaveBeenCalled();
  await expect(
    service.refreshSessionSelection({ kind: 'local-owner', id: newEntityId() }, selection)
  ).rejects.toThrow();
  await expect(
    service.refreshSessionSelection(owner, { ...selection, capabilityIds: [newEntityId()] })
  ).rejects.toThrow();
});

it('follows matching capabilities across package versions and rejects removed session entrypoints', async () => {
  const f = await fixture();
  const available = await service.capabilities(owner, f.installation.id, 'session');
  const selection = {
    installationId: f.installation.id,
    revisionId: f.installation.effective!.revisionId,
    capabilityIds: [available.find((entry) => entry.key === 'visible')!.id]
  };
  const definition = structuredClone(f.definition);
  definition.version = '2.0.0';
  const append = () =>
    service.appendVersion(owner, f.installation.appId, {
      files: [
        {
          path: 'app.yaml',
          base64: Buffer.from(serializeAppDefinitionYaml(definition)).toString('base64')
        }
      ]
    });
  const next = await append();
  await service.catalog.publish(
    owner,
    f.installation.appId,
    next.id,
    (await service.catalog.get(owner, f.installation.appId))!.publication.revision
  );
  const updated = await service.changeInstallationVersion(
    owner,
    f.installation.id,
    f.installation.controlRevision,
    next.id,
    {}
  );
  const refreshed = await service.refreshSessionSelection(owner, selection);
  expect(refreshed.revisionId).toBe(updated.effective!.revisionId);
  expect(refreshed.capabilityIds).toHaveLength(1);
  definition.version = '3.0.0';
  definition.entrypoints = [
    { key: 'settings', action: 'configure', title: 'Settings', target: { kind: 'application' } }
  ];
  const removed = await append();
  await service.catalog.publish(
    owner,
    f.installation.appId,
    removed.id,
    (await service.catalog.get(owner, f.installation.appId))!.publication.revision
  );
  await service.changeInstallationVersion(
    owner,
    updated.id,
    updated.controlRevision,
    removed.id,
    {}
  );
  await expect(service.refreshSessionSelection(owner, selection)).rejects.toThrow(
    'app_unavailable'
  );
});

it.each(['sqlite', 'memory'] as const)(
  'retains the accepted application snapshot through uninstall, retry and projection rebuild (%s)',
  async (storage) => {
    const f = await fixture();
    const available = await service.capabilities(owner, f.installation.id, 'session');
    const selection = [
      {
        installationId: f.installation.id,
        revisionId: f.installation.effective!.revisionId,
        capabilityIds: available.map((capability) => capability.id)
      }
    ];
    const core = createMemorySessionCore();
    let store =
      storage === 'sqlite'
        ? new SqliteSessionStore(db, { bindSessionRun: async () => ({ outcome: 'bound' }) })
        : new InMemorySessionStore(core);
    if (store instanceof SqliteSessionStore) await store.initialize();
    const admission =
      storage === 'sqlite'
        ? new SqliteSessionAdmission(db, {
            ownsExecution: async () => true,
            liveRootExists: async () => false,
            targetRun: async () => null,
            liveRunIds: async () => [],
            latestMainlineStatus: async () => null,
            liveRootRun: async () => null,
            mainlineRun: async () => null,
            liveRuns: async () => [],
            inputRun: async () => null,
            sessionHasLiveRuns: async () => false
          })
        : new InMemorySessionAdmission(core);
    let malformed = true;
    const preflight = vi.fn(async () => {
      const tools = await f.authority.resolve(principal, selection);
      return {
        ok: true as const,
        executionBinding: {
          tools: malformed
            ? tools.map((tool) => ({ ...tool, applicationDisplay: undefined }))
            : tools
        }
      };
    });
    const sessions = new SessionService({
      store,
      admission,
      application: allowedSessionApplication,
      execution: {
        preflight,
        // Test admission and storage only; no external provider is called.
        submitRun: async () => ({ outcome: 'deferred', reason: 'session_busy' }),
        cancelRun: async () => true
      }
    });
    const actor = { type: 'human' as const, id: owner.id };
    const scope = { tenantId: principal.tenantId, workspaceId: principal.workspaceId };
    const draft = await sessions.createDraft(scope.tenantId, actor);
    const body = {
      submissionToken: draft.submissionToken,
      kind: 'advance' as const,
      applications: selection,
      content: { text: 'Search', applications: [{ name: 'Forged label', credentials: 'secret' }] }
    };
    // A broken trusted adapter must not partially consume the input or draft.
    await expect(sessions.submit(scope, actor, body)).rejects.toThrow();
    if (storage === 'memory') expect(core.sessions.size).toBe(0);
    else expect((await db.query('SELECT id FROM session_inputs')).rows).toEqual([]);
    malformed = false;
    const accepted = await sessions.submit(scope, actor, body);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error(accepted.message);
    const expected = [
      {
        appId: f.installation.appId,
        installationId: f.installation.id,
        versionId: f.installation.requestedVersionId,
        revisionId: selection[0]!.revisionId,
        name: f.definition.meta.name,
        version: f.definition.version,
        capabilities: available.map((capability) => ({
          id: capability.id,
          title: capability.title
        }))
      }
    ];
    const read = async () => {
      await new SessionItemProjection({ store }).advance(scope, accepted.sessionId);
      const items = await store.listItems(scope, accepted.sessionId);
      return items.find((item) => item.itemId === `input:${accepted.inputId}`)?.payload;
    };
    expect(await read()).toMatchObject({ applications: expected });
    await service.controlInstallation(owner, f.installation.id, {
      action: 'uninstall',
      expectedRevision: f.installation.controlRevision
    });
    await expect(f.authority.resolve(principal, selection)).rejects.toThrow();
    const replay = await sessions.submit(scope, actor, body);
    expect(replay).toMatchObject({ ok: true, inputId: accepted.inputId });
    expect(preflight).toHaveBeenCalledTimes(2);
    // Rebuild from durable events, including after a SQLite handle is reopened.
    await store.resetItemProjection(scope, accepted.sessionId);
    if (storage === 'sqlite') {
      await service.dispose();
      await db.close();
      db = await SqliteDatabase.open(join(directory, 'apps.sqlite'));
      store = new SqliteSessionStore(db, { bindSessionRun: async () => ({ outcome: 'bound' }) });
      await store.initialize();
    }
    const restored = await read();
    expect(restored).toMatchObject({ applications: expected });
    const snapshot = (restored as { applications: unknown }).applications;
    expect(JSON.stringify(snapshot)).not.toMatch(
      /Forged|secret|credential|inputSchema|componentKey/
    );
  }
);

it('projects the union of declared session entrypoints and rejects other prepared capabilities before authorization', async () => {
  const f = await fixture();
  const all = await service.capabilities(owner, f.installation.id);
  const url = `/api/v1/applications/installations/${f.installation.id}/capabilities`;
  expect(all).toHaveLength(5);
  expect((await http.inject({ url })).json()).toEqual(all);
  const visible = await http.inject({ url: url + '?usage=session' });
  expect(visible.statusCode).toBe(200);
  const available = visible.json<typeof all>();
  expect(available.map((cap) => cap.key)).toEqual([
    'visible',
    discoveredApplicationCapabilityKey('session-dynamic', 'visible')
  ]);
  for (const capability of all) {
    const pin = [
      {
        installationId: f.installation.id,
        revisionId: capability.installationRevisionId,
        capabilityIds: [capability.id]
      }
    ];
    const calls = f.authorize.mock.calls.length;
    if (available.some((cap) => cap.id === capability.id)) {
      expect(await f.authority.resolve(principal, pin)).toHaveLength(1);
    } else {
      await expect(f.authority.resolve(principal, pin)).rejects.toThrow(
        'application_session_entrypoint_required'
      );
      expect(f.authorize).toHaveBeenCalledTimes(calls);
    }
  }
  expect((await http.inject({ url: url + '?usage=anything' })).statusCode).toBe(400);
  expect((await http.inject({ url: url + '?usage=session&ownerId=foreign' })).statusCode).toBe(400);
});

it('keeps applications without a session entrypoint installed without exposing their operations to sessions', async () => {
  const f = await fixture('none');
  const all = await service.capabilities(owner, f.installation.id);
  expect(all).toHaveLength(5);
  expect(await service.capabilities(owner, f.installation.id, 'session')).toEqual([]);
  await expect(
    f.authority.resolve(principal, [
      {
        installationId: f.installation.id,
        revisionId: all[0]!.installationRevisionId,
        capabilityIds: [all[0]!.id]
      }
    ])
  ).rejects.toThrow('application_session_entrypoint_required');
  expect(f.authorize).not.toHaveBeenCalled();
});

it('rejects non-session capabilities again during binding revalidation and commit admission', async () => {
  const f = await fixture();
  const all = await service.capabilities(owner, f.installation.id);
  const selected = all.find((cap) => cap.key === 'visible')!;
  const hidden = all.find((cap) => cap.key === 'hidden')!;
  const [tool] = await f.authority.resolve(principal, [
    {
      installationId: f.installation.id,
      revisionId: selected.installationRevisionId,
      capabilityIds: [selected.id]
    }
  ]);
  const substituted = {
    ...tool!,
    capability: `app.${hidden.id}`,
    operations: ['hidden'],
    application: { ...tool!.application!, capabilityId: hidden.id }
  };
  await expect(f.authority.revalidate(principal, substituted)).rejects.toThrow(
    'application_session_entrypoint_required'
  );
  const commit = vi.fn(async () => 'must not commit');
  await expect(f.authority.withCommitGuard(principal, [substituted], commit)).rejects.toThrow(
    'application_session_entrypoint_required'
  );
  expect(commit).not.toHaveBeenCalled();
});

it('expands a discover selector only through its own declaration and keeps stopped or foreign installations inaccessible', async () => {
  const f = await fixture('discover');
  expect(
    (await service.capabilities(owner, f.installation.id, 'session')).map((cap) => cap.key)
  ).toEqual([
    'visible',
    discoveredApplicationCapabilityKey('session-dynamic', 'visible'),
    discoveredApplicationCapabilityKey('session-dynamic', 'hidden')
  ]);
  await expect(
    service.capabilities({ kind: 'local-owner', id: newEntityId() }, f.installation.id, 'session')
  ).rejects.toMatchObject({ code: 'app_not_found' });
  await service.controlInstallation(owner, f.installation.id, {
    expectedRevision: f.installation.controlRevision,
    action: 'disable'
  });
  expect(await service.capabilities(owner, f.installation.id, 'session')).toEqual([]);
});

it('requires the exact declaration, export and installation binding when checking session exposure', async () => {
  const f = await fixture();
  const all = await service.capabilities(owner, f.installation.id);
  const capability = all.find((cap) => cap.key === 'visible')!;
  const source = (await service.resolveCapability(
    owner,
    f.installation.id,
    capability.installationRevisionId,
    capability.id
  ))!;
  for (const patch of [
    { exportName: 'hidden' },
    { componentKey: 'other' },
    { capabilityId: newEntityId() },
    { installationId: newEntityId() },
    { installationRevisionId: newEntityId() }
  ])
    expect(
      applicationCapabilityDeclaredForSession(f.definition, capability, {
        ...source.binding,
        ...patch
      })
    ).toBe(false);
  expect(
    applicationCapabilityDeclaredForSession(
      f.definition,
      { ...capability, kind: 'resource' },
      source.binding
    )
  ).toBe(false);
  const dynamic = all.find(
    (cap) => cap.key === discoveredApplicationCapabilityKey('session-dynamic', 'visible')
  )!;
  const dynamicSource = (await service.resolveCapability(
    owner,
    f.installation.id,
    dynamic.installationRevisionId,
    dynamic.id
  ))!;
  const narrowed: AppDefinition = structuredClone(f.definition);
  narrowed.capabilities = narrowed.capabilities.map((cap) =>
    cap.key === 'session-dynamic' && cap.kind === 'discovery'
      ? { ...cap, exports: { mode: 'allowlist', names: ['hidden'] } }
      : cap
  );
  expect(applicationCapabilityDeclaredForSession(narrowed, dynamic, dynamicSource.binding)).toBe(
    false
  );
});
