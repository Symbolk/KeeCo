import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import {
  AuthorizationPortService,
  DELEGATION_RESOURCE_TYPE,
  SqliteLocalOwnerStore,
  SqliteAuthorityCeilingSource
} from '@keeco/identity';
import {
  SqliteRunStore,
  buildExecutionBinding,
  type ExecutionPrincipal
} from '@keeco/agent-runtime';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import {
  AppStoreError,
  publicationBinding,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  SqliteAppStoreCredentialReferences
} from '@keeco/app-store';
import {
  ConnectionManagementGate,
  ConnectionInvocationService,
  ConnectorRegistry,
  SqliteConnectionCoreStore,
  EgressService
} from '@keeco/connections';
import {
  AgentRunBridge,
  HarnessBootstrap,
  defineNativeTargetToolDefinitions,
  ConnectorToolPreparation,
  ConnectorToolTarget,
  createConnectorRunAuthority
} from '@keeco/execution-plane';
import { httpAppDescription } from '@keeco/plugins/composition';
import { localAppStoreInsights } from '../apps/api/src/app-store-insights.js';
import { AppStoreHttpHost } from '../packages/plugins/dist/composition/app-store-http-host.js';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import {
  httpRequestProviderDefinition,
  httpRequestConnectorDefinition
} from '../packages/plugins/dist/builtin/connectors/http-request/connector.js';
import { LocalAppStoreCredentialAuthority } from '../apps/api/src/app-store-credential-authority.js';
import { LocalHttpApplicationExecution } from '../apps/api/src/app-store-http-execution.js';
import {
  FixtureSessionTable,
  createMemoryPersistencePlugin,
  fixtureResolver
} from './fixtures/dsh-run-path/helpers.js';

// Real isolated SQLite owner, encrypted credentials, catalog/preparation, native dispatch and receipts.
// Only the HTTP transport is deterministic: these tests prove protocol/authorization, not Internet or model behavior.
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-http-execution-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  cleanup.push(() => db.close());
  const box = new SecretsBox({ masterKey: generateMasterKey() });
  const owners = await SqliteLocalOwnerStore.open(db, {
    sessionTtlMs: 60000,
    deviceName: 'isolated-http-execution',
    sealer: {
      activeKeyId: async () => 'isolated',
      seal: async (text, aad) => box.encrypt(text, Buffer.from(aad ?? [])),
      unseal: async (text, aad) => box.decrypt(text, Buffer.from(aad ?? []))
    }
  });
  const local = await owners.ensure();
  const ceiling = await (
    await SqliteAuthorityCeilingSource.open(db)
  ).ceiling({ subject: { kind: 'local-owner', ownerId: local.ownerId }, workspaceId: 'default' });
  if (!ceiling.ok || !ceiling.facts.localOwnerAuthentication)
    throw new Error('missing owner proof');
  const principal: ExecutionPrincipal = {
    tenantId: local.tenantId,
    workspaceId: 'default',
    subject: { kind: 'user', id: local.userId },
    source: 'trusted-local',
    delegatedBy: null,
    localOwnerAuthentication: ceiling.facts.localOwnerAuthentication
  };
  const owner = { kind: 'local-owner' as const, id: local.ownerId };
  const managementPrincipal = {
    kind: 'local-owner' as const,
    ownerId: local.ownerId,
    deviceId: local.deviceId,
    scope: { tenantId: local.tenantId, userId: local.userId },
    proof: {
      kind: 'loopback' as const,
      channel: 'trusted-host' as const,
      verifiedAt: new Date().toISOString()
    }
  };
  const state = {
    hostAvailable: true,
    sends: 0,
    validations: 0,
    beforeCredential: undefined as (() => Promise<void>) | undefined,
    afterSend: async () => {}
  };
  const actorActive = async () => {
    const current = await owners.current().catch(() => null);
    return (
      current?.ownerId === local.ownerId &&
      current.deviceId === local.deviceId &&
      current.tenantId === local.tenantId &&
      current.userId === local.userId
    );
  };
  const allow = () => ({
    effect: 'allow' as const,
    decisionId: newEntityId(),
    policyVersion: 'isolated',
    expiresAt: null,
    obligations: []
  });
  const core = new SqliteConnectionCoreStore(db);
  await core.migrate();
  const credentials = await SqliteCredentialStore.open(db, box);
  const catalog = await SqliteAppStoreCatalog.open(db);
  const installations = await SqliteAppStoreInstallations.open(db);
  const credentialAuthority = new LocalAppStoreCredentialAuthority({
    store: await SqliteAppStoreCredentialReferences.open(db),
    credentials,
    core,
    catalog,
    management: new ConnectionManagementGate({
      store: core,
      authorization: { authorize: async () => allow() }
    }),
    principal: async (requested) =>
      (await actorActive()) && requested.kind === owner.kind && requested.id === owner.id
        ? managementPrincipal
        : null
  });
  const reserved = await catalog.reserveSource(owner, httpAppDescription());
  const evidence = await new NativeAppStoreSource(catalog).verify(
    await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
  );
  if (!evidence) throw new Error('native publication rejected');
  await catalog.publishAdmitted(
    owner,
    reserved.item.id,
    reserved.version.id,
    reserved.item.head.revision,
    { id: newEntityId(), acceptedAt: new Date().toISOString(), evidence }
  );
  const connectionId = newEntityId();
  await core.insertConnection({
    connectionId,
    tenantId: local.tenantId,
    userId: local.userId,
    providerId: 'http-request',
    providerAppId: null,
    externalAccountId: null,
    authMethod: 'secret-input',
    grantedScopes: ['http.request'],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    expiresAt: null
  });
  const token = 'isolated-http-execution-secret';
  await credentials.modifyRecord(local.tenantId, credentialKey('connection', connectionId), () => ({
    kind: 'bearer',
    audience: 'https://isolated.example',
    token
  }));
  const ref = await credentialAuthority.issue(managementPrincipal, reserved.item.id, connectionId);
  const registry = new ConnectorRegistry();
  const provider = {
    ...httpRequestProviderDefinition(),
    transport: {
      prepare: async () => ({
        send: async (request: Request) => {
          state.sends++;
          expect(request.headers.get('authorization')).toBe(`Bearer ${token}`);
          await state.afterSend();
          return new Response(
            JSON.stringify({ privateResult: 'must-not-publish-after-revocation' }),
            { headers: { 'content-type': 'application/json' } }
          );
        }
      })
    }
  };
  const connector = httpRequestConnectorDefinition();
  const unregisterProvider = registry.provider(provider);
  const unregisterConnector = registry.connector(connector);
  const incarnation = newEntityId();
  const host = new AppStoreHttpHost(catalog, installations, {
    owner,
    target: { kind: 'local-device', host: 'desktop', hostId: local.deviceId },
    probe: async () => {
      if (
        !state.hostAvailable ||
        registry.providerOf(provider.id) !== provider ||
        registry.connectorOf(connector.id) !== connector
      )
        throw new AppStoreError('app_store_host_unavailable');
      return { incarnation, version: connector.version };
    },
    credential: async (requested, itemId, secretRef) => {
      const callback = state.beforeCredential;
      state.beforeCredential = undefined;
      await callback?.();
      const reference = await credentialAuthority.resolve(requested, {
        itemId,
        configurationKey: 'credential',
        secretRef
      });
      return {
        secretRef: reference.id,
        connectionId: reference.recordId,
        tenantId: reference.tenantId
      };
    }
  });
  cleanup.push(() => host.dispose());
  const plan = await installations.createPlan(
    owner,
    {
      itemId: reserved.item.id,
      versionId: reserved.version.id,
      host: 'desktop',
      versionPolicy: 'fixed',
      configuration: [{ itemId: reserved.item.id, values: { credential: ref } }]
    },
    host.host.target
  );
  const committed = await installations.commit(owner, plan.id, newEntityId());
  await host.tick();
  const store = await SqliteRunStore.open(db);
  await db.query(
    'CREATE TABLE IF NOT EXISTS session_aliases (session_id TEXT NOT NULL,source_kind TEXT NOT NULL)'
  );
  const ctx = new Context();
  cleanup.push(() => ctx.fiber.dispose());
  const runAuthority = createConnectorRunAuthority({
    store,
    hostAuthority: 'device',
    proofActive: actorActive,
    operationOf: (_connector, operation) =>
      connector.operations.find((entry) => entry.id === operation) ?? null
  });
  const authorization = new AuthorizationPortService(ctx, { hostAuthority: 'device' });
  authorization.evaluator(DELEGATION_RESOURCE_TYPE, runAuthority.evaluator);
  authorization.evaluator('http.service', { authority: 'device', evaluate: async () => allow() });
  const lane = new ConnectionInvocationService({
    registry,
    store: core,
    credentials,
    egress: new EgressService(ctx),
    authorization,
    hostFacts: {
      profile: 'desktop',
      platform: 'darwin',
      arch: 'arm64',
      clis: {},
      publicIngress: false,
      loopbackCallback: true,
      keystore: 'keychain'
    }
  });
  const execution = new LocalHttpApplicationExecution({
    host: () => (state.hostAvailable ? host : undefined),
    invocation: () => lane,
    core,
    actorActive
  });
  const boundTools = await execution.resolve(principal, [
    {
      connectorId: 'http-request',
      connectionId,
      storeInstallationId: committed.installation.id,
      operations: ['get']
    }
  ]);
  const budget = { maxCalls: 10, maxAttemptsPerCall: 2, runDeadlineMs: 60000 };
  const binding = buildExecutionBinding({
    principal,
    agent: null,
    model: null,
    skills: [],
    budget,
    tools: boundTools,
    targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
    compilerVersion: 'execution-binding-compiler/v1'
  });
  const originalBinding = JSON.stringify(binding);
  const runId = newEntityId(),
    capability = 'connector.http-request.get';
  await store.submitRun({
    runId,
    taskId: newEntityId(),
    tenantId: principal.tenantId,
    workspaceId: principal.workspaceId,
    authority: 'isolated',
    idempotencyKey: runId,
    idempotencyDigest: runId,
    prompt: '',
    tools: [capability],
    budget,
    binding,
    principal,
    history: null,
    executionKind: 'harness',
    now: new Date()
  });
  const ledger = new SqliteRunLedgerPort(db);
  const target = new ConnectorToolTarget({
    store,
    connections: () => null,
    connectionInvocation: () => lane,
    connectionPrincipalOf: ({ runId }) => runAuthority.principalOf(runId),
    validateInstalledBinding: async (input) => {
      state.validations++;
      await execution.validate(input);
    }
  });
  cleanup.push(() => target.close());
  const harness = new HarnessBootstrap({ role: 'api', ownerId: 'isolated-http-execution' });
  cleanup.push(() => harness.close());
  const generation = await harness.mount({
    role: 'api',
    ownerId: 'isolated-http-execution',
    publicationId: 'isolated',
    entries: [{ id: 'persistence', name: 'persistence' }],
    moduleResolver: fixtureResolver(
      new Map([
        ['persistence', createMemoryPersistencePlugin('persistence', [], new FixtureSessionTable())]
      ])
    )
  });
  const tools = generation
    .internalContext()
    .get('tools') as import('@keeco/harness/runtime/tools').ToolRuntime;
  tools.register(
    defineNativeTargetToolDefinitions({
      target,
      capabilityId: capability,
      runFor: async () => (await store.getRun(runId))!
    })[0]!
  );
  const bridge = new AgentRunBridge(
    generation,
    ledger,
    { port: {} as never, policy: async () => ({ kind: 'allow' }) },
    undefined,
    undefined,
    undefined,
    new ConnectorToolPreparation({
      store,
      invocation: () => lane,
      principalOf: runAuthority.principalOf,
      timeoutMs: 2000
    })
  );
  cleanup.push(() => bridge.dispose());
  const active = await bridge.start({
    executionBinding: binding,
    executionGeneration: (await store.getRun(runId))!.leaseGeneration,
    ownership: {
      runId,
      runtimeSessionId: newEntityId(),
      tenantId: principal.tenantId,
      workspaceId: principal.workspaceId,
      conversationId: newEntityId(),
      publicationId: 'isolated',
      generationId: generation.id,
      createdAt: new Date().toISOString()
    },
    agentOptions: { provider: 'not-used', model: 'not-used' },
    resume: false
  });
  return {
    db,
    catalog,
    installation: committed.installation,
    core,
    registry,
    provider,
    connector,
    unregisterProvider,
    unregisterConnector,
    host,
    execution,
    installations,
    owner,
    principal,
    binding,
    connectionId,
    state,
    ref,
    credentialAuthority,
    managementPrincipal,
    store,
    ledger,
    runId,
    originalBinding,
    invoke: (url = 'https://isolated.example/value', callId = 'http-installed') =>
      tools.execute({
        callId: callId as never,
        name: capability,
        arguments: { url },
        agent: active.agent,
        signal: new AbortController().signal
      }),
    revoke: () => credentialAuthority.revoke(managementPrincipal, ref.secretRef),
    disable: async () => {
      const current = (await installations.get(owner, committed.installation.id))!;
      await installations.control(owner, current.id, {
        action: 'disable',
        expectedRevision: current.controlRevision,
        idempotencyKey: 'disable'
      });
    },
    receipt: async () =>
      (await ledger.loadCorrelations(runId)).find((entry) => entry.callId === 'tool:http-installed')
  };
}

it('invokes the actual installed HTTP adapter through native preparation, encrypted credential injection and the original receipt', async () => {
  const f = await fixture();
  const result = await f.invoke('https://isolated.example/private-path?token=private-query');
  expect(result.isError, JSON.stringify(result)).toBe(false);
  expect(f.state.sends).toBe(1);
  expect(f.state.validations).toBeGreaterThan(0);
  expect((await f.receipt())?.receipt).toMatchObject({ outcome: 'succeeded' });
  expect(await f.store.getRunConnection(f.runId, 'http-request')).toEqual({
    kind: 'local',
    connectionId: f.connectionId
  });
  expect(JSON.stringify((await f.store.getRun(f.runId))!.binding)).toBe(f.originalBinding);
  expect(JSON.stringify(result)).not.toContain('isolated-http-execution-secret');
  const insights = localAppStoreInsights({
    db: f.db,
    catalog: f.catalog,
    currentOwner: async () => ({
      ownerId: f.owner.id,
      tenantId: f.principal.tenantId,
      userId: f.principal.subject.id
    })
  });
  const usage = await insights.usage(f.installation, { limit: 30 });
  expect(usage.available).toBe(true);
  expect(await insights.uninstallImpact(f.installation)).toMatchObject({
    available: true,
    effects: {
      newUses: 'denied',
      runningUses: 'next-use-revalidated',
      otherInstallations: 'retained'
    }
  });
  expect(usage.records).toHaveLength(1);
  expect(usage.records[0]).toMatchObject({
    runId: f.runId,
    evidence: 'run-binding',
    calls: {
      more: false,
      records: [
        {
          callId: 'tool:http-installed',
          capability: 'connector.http-request.get',
          outcome: 'succeeded',
          destination: 'https://isolated.example'
        }
      ]
    }
  });
  expect(JSON.stringify(usage)).not.toContain('isolated-http-execution-secret');
  expect(JSON.stringify(usage)).not.toContain('private-path');
  expect(JSON.stringify(usage)).not.toContain('private-query');
  expect((await f.invoke('https://isolated.example/second', 'http-installed-2')).isError).toBe(
    false
  );
  const first = await insights.usage(f.installation, { limit: 30, runId: f.runId, callLimit: 1 });
  expect(first.records[0]?.calls).toMatchObject({ more: true, nextCursor: 'tool:http-installed' });
  const second = await insights.usage(f.installation, {
    limit: 30,
    runId: f.runId,
    callLimit: 1,
    callAfter: first.records[0]!.calls!.nextCursor!
  });
  expect(second.records[0]?.calls).toMatchObject({
    more: false,
    nextCursor: null,
    records: [{ callId: 'tool:http-installed-2' }]
  });
  expect(
    (await insights.usage(f.installation, { limit: 30, runId: newEntityId(), callLimit: 1 }))
      .records
  ).toEqual([]);
  await expect(
    insights.usage(f.installation, { limit: 30, callAfter: 'tool:http-installed' })
  ).rejects.toMatchObject({ code: 'app_store_invalid' });
});

it.each([
  'reference',
  'disable',
  'missing-host',
  'owner',
  'closed-host',
  'provider-replaced',
  'connector-replaced'
] as const)('refuses %s before transport and records the original failure', async (boundary) => {
  const f = await fixture();
  if (boundary === 'reference') await f.revoke();
  if (boundary === 'disable') await f.disable();
  if (boundary === 'missing-host') f.state.hostAvailable = false;
  if (boundary === 'owner')
    await f.db.query('UPDATE host_owners SET owner_id=? WHERE singleton=1', [newEntityId()]);
  if (boundary === 'closed-host') await f.host.dispose();
  if (boundary === 'provider-replaced') {
    f.unregisterProvider();
    f.registry.provider({ ...f.provider });
  }
  if (boundary === 'connector-replaced') {
    f.unregisterConnector();
    f.registry.connector({ ...f.connector });
  }
  const result = await f.invoke();
  expect(result.isError, JSON.stringify(result)).toBe(true);
  expect(f.state.sends).toBe(0);
  expect((await f.receipt())?.receipt).toMatchObject({ outcome: 'failed' });
  expect(JSON.stringify(result)).not.toContain('must-not-publish-after-revocation');
});

it('does not publish a read result when its original reference is revoked during transport', async () => {
  const f = await fixture();
  f.state.afterSend = f.revoke;
  const result = await f.invoke();
  expect(result.isError).toBe(true);
  expect(f.state.sends).toBe(1);
  expect((await f.receipt())?.receipt).toMatchObject({ outcome: 'failed' });
  expect(JSON.stringify(result)).not.toContain('must-not-publish-after-revocation');
  expect(JSON.stringify(await f.receipt())).not.toContain('must-not-publish-after-revocation');
});

it.each(['provider_app_id', 'external_account_id', 'auth_method'] as const)(
  'rejects %s changing while installed validation awaits the original credential authority',
  async (column) => {
    const f = await fixture();
    f.state.beforeCredential = async () => {
      // Deliberate isolated-store fault injection: production authorization APIs do not permit identity replacement.
      await f.db.query(`UPDATE connections SET ${column}=? WHERE id=?`, [
        column === 'auth_method' ? 'oauth2' : newEntityId(),
        f.connectionId
      ]);
    };
    const result = await f.invoke();
    expect(f.state.validations).toBeGreaterThan(0);
    expect(result.isError).toBe(true);
    expect(f.state.sends).toBe(0);
    expect((await f.receipt())?.receipt).toMatchObject({ outcome: 'failed' });
  }
);
