import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';
import { buildExecutionBinding, invocationOf, type ExecutionPrincipal } from '@keeco/agent-runtime';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  serializeAppDefinitionYaml
} from '@keeco/app-store';
import {
  SqliteApplicationMcpApprovals,
  SqliteMcpIntentStore,
  inspectMcpHttpEndpoint,
  type ApplicationMcpApprovalView,
  type InvocationContext
} from '@keeco/protocol-mcp';
import {
  applicationMcpTransportSchema,
  applicationMcpApprovalViewSchema,
  type AppOwner,
  type AppInstallation
} from '@keeco/contracts';
import {
  ApplicationMcpRuntime,
  admitDeclarativeApplicationVersion
} from '../apps/api/src/application-mcp-runtime.js';
import { loopbackPeer, until, type LoopbackPeer } from './fixtures/mcp-installed/helpers.js';

// Real SQLite, cipher and loopback protocol. The deterministic invocation authority
// tests host binding boundaries; it does not attest real-model or Session dispatch.
describe('app.yaml MCP component', () => {
  const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const other: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const target = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
  const principal: InvocationContext['principal'] = {
    tenantId: newEntityId(),
    workspaceId: newEntityId(),
    subjectId: owner.id,
    subjectKind: 'user',
    source: 'http-session'
  };
  const secret = 'Bearer canonical-app-protocol-fixture';
  let directory: string, db: SqliteDatabase, service: ApplicationService;
  let mcp: ApplicationMcpRuntime, approvals: SqliteApplicationMcpApprovals;
  let peer: LoopbackPeer, installation: AppInstallation, approval: ApplicationMcpApprovalView;
  let allowed: boolean;
  let authorizationGate: Promise<void> | undefined;
  let authorizationEntered: (() => void) | undefined;
  const openProgram = vi.fn(async () => {
    throw new Error('Inspection must not launch a process');
  });
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-app-mcp-'));
    db = await SqliteDatabase.open(join(directory, 'apps.sqlite'));
    peer = await loopbackPeer();
    const yaml = (
      await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url), 'utf8')
    ).replace('names: [search]', 'names: [echo, whoami]');
    const catalog = await SqliteAppCatalog.open(db);
    service = new ApplicationService(
      catalog,
      [{ files: [{ path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') }] }],
      await SqliteAppInstallations.open(db, catalog)
    );
    approvals = await SqliteApplicationMcpApprovals.open(db);
    const cipher = new SecretsBox({ masterKey: generateMasterKey() });
    allowed = false;
    authorizationGate = undefined;
    authorizationEntered = undefined;
    openProgram.mockClear();
    mcp = new ApplicationMcpRuntime({
      applications: service,
      approvals,
      intents: await SqliteMcpIntentStore.open(db),
      cipher: {
        seal: async (value, aad) => cipher.encrypt(value, aad),
        unseal: async (value, aad) => cipher.decrypt(value, aad)
      },
      principal: async (actor) => (actor.id === owner.id ? principal : null),
      host: { open: openProgram },
      executable: (id, isolation) => id === 'approved-program' && isolation === 'operator-approved',
      programs: () => [
        { executableId: 'approved-program', isolationProfile: 'operator-approved' },
        { executableId: 'not-approved', isolationProfile: 'operator-approved' },
        { executableId: 'approved-program', isolationProfile: 'wrong-profile' }
      ],
      authorizeInvocation: async ({ invocation, reference, toolName }) => {
        expect(invocation.tool?.application).toEqual(reference);
        expect(invocation.tool?.operations).toEqual([toolName]);
        authorizationEntered?.();
        await authorizationGate;
        return allowed;
      }
    });
    service.attachConnectionAuthority('keeco.mcp', 'mcp', mcp.authority);
    service.attachHost({
      target,
      driver: () => mcp.driver,
      admit: async (record, version) =>
        admitDeclarativeApplicationVersion(service, record.owner, record.appId, version.id)
    });
    const [detail] = await service.initialize(owner);
    installation = await service.requestInstallation(owner, target, {
      requestKey: 'mcp-fixture',
      appId: detail!.app.id,
      versionId: detail!.version.id,
      configuration: {}
    });
    approval = await mcp.configure(owner, installation.id, 'knowledge', config());
  });
  afterEach(async () => {
    await service.dispose();
    await mcp.close();
    await peer.close();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const config = () => ({
    expectedInstallationRevision: installation.controlRevision,
    expectedRevision: null,
    transport: {
      kind: 'http' as const,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true
    },
    profile: '2026-07-28' as const,
    tools: ['echo', 'whoami'],
    credentials: { authorization: secret }
  });
  it('inspects addresses and host options without connecting, launching or granting access', async () => {
    expect(
      await mcp.inspectEndpoint(owner, installation.id, 'knowledge', {
        url: peer.url,
        expectedInstallationRevision: installation.controlRevision
      })
    ).toEqual({ url: peer.url, addresses: ['127.0.0.1'], privateNetwork: true });
    expect(await mcp.connectionOptions(owner, installation.id, 'knowledge')).toEqual({
      programs: [{ executableId: 'approved-program', isolationProfile: 'operator-approved' }]
    });
    for (const actor of [other]) {
      await expect(
        mcp.connectionOptions(actor, installation.id, 'knowledge')
      ).rejects.toMatchObject({ code: 'app_not_found' });
      await expect(
        mcp.inspectEndpoint(actor, installation.id, 'knowledge', {
          url: peer.url,
          expectedInstallationRevision: installation.controlRevision
        })
      ).rejects.toMatchObject({ code: 'app_not_found' });
    }
    await expect(
      mcp.inspectEndpoint(owner, installation.id, 'knowledge', {
        url: peer.url,
        expectedInstallationRevision: installation.controlRevision + 1
      })
    ).rejects.toMatchObject({ code: 'app_conflict' });
    await expect(
      mcp.configure(owner, installation.id, 'knowledge', {
        ...config(),
        expectedRevision: approval.revision,
        transport: {
          kind: 'stdio',
          executableId: 'not-approved',
          isolationProfile: 'operator-approved'
        }
      })
    ).rejects.toMatchObject({ code: 'app_unavailable' });
    expect(openProgram).not.toHaveBeenCalled();
    expect(peer.authorizations).toHaveLength(0);
    expect(peer.lists).toBe(0);
    expect(peer.calls).toHaveLength(0);
    expect(
      applicationMcpApprovalViewSchema.safeParse({ ...approval, sealedCredentials: 'private' })
        .success
    ).toBe(false);
  });
  it('classifies literal IP addresses without sending a request and rejects embedded credentials', async () => {
    for (const [address, privateNetwork] of [
      ['::1', true],
      ['fd00::1', true],
      ['8.8.8.8', false],
      ['2001:4860:4860::8888', false]
    ] as const) {
      const url = `http://${address.includes(':') ? `[${address}]` : address}/mcp`;
      const result = await inspectMcpHttpEndpoint(url);
      expect(result).toEqual({ url, addresses: [address], privateNetwork });
      expect(
        applicationMcpTransportSchema.safeParse({
          kind: 'http',
          ...result,
          privateNetwork: undefined,
          allowPrivateNetwork: privateNetwork
        }).success
      ).toBe(false);
      expect(
        applicationMcpTransportSchema.safeParse({
          kind: 'http',
          url,
          addresses: result.addresses,
          allowPrivateNetwork: privateNetwork
        }).success
      ).toBe(true);
    }
    for (const url of [
      'file:///tmp/server',
      'http://user:password@127.0.0.1/mcp',
      'http://127.0.0.1/mcp#fragment'
    ])
      await expect(inspectMcpHttpEndpoint(url)).rejects.toThrow();
    expect(peer.authorizations).toHaveLength(0);
  });
  it('reports a recoverable MCP connection error when the real peer is offline', async () => {
    await peer.close();
    peer.close = async () => {};
    const failed = await service.bindConnection(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'knowledge-service',
      authority: { service: 'keeco.mcp', reference: approval.id },
      configuration: {}
    });
    expect(failed.observedState).toBe('failed');
    expect(failed.failure).toEqual({
      code: 'component-unavailable',
      message: 'MCP 服务初始化失败或超时，请检查网络、服务认证和协议版本后重试。'
    });
    expect(await service.capabilities(owner, installation.id, 'session')).toEqual([]);
  });
  const bind = async () => {
    installation = await service.bindConnection(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'knowledge-service',
      authority: { service: 'keeco.mcp', reference: approval.id },
      configuration: {}
    });
    expect(installation.observedState, JSON.stringify(installation.failure)).toBe('ready');
    return (await service.admitted(owner, 'example.knowledge'))!;
  };
  const invocation = async (toolName = 'echo'): Promise<InvocationContext> => {
    const admitted = (await service.admitted(owner, 'example.knowledge'))!;
    const binding = admitted.revision.bindings.find((entry) => entry.exportName === toolName)!;
    return {
      runId: newEntityId(),
      callId: newEntityId(),
      attemptId: newEntityId(),
      generation: 1,
      bindingDigest: 'sha256:protocol-fixture',
      principal,
      modelIdentifier: null,
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: {
        capability: 'application.invoke',
        capabilityVersion: '1',
        plugin: null,
        operations: [toolName],
        application: {
          kind: 'invocation',
          installationId: installation.id,
          versionId: installation.requestedVersionId,
          componentKey: 'knowledge',
          controlRevision: installation.controlRevision,
          revisionId: admitted.revision.id,
          capabilityId: binding.capabilityId
        }
      }
    };
  };
  it('configures without network, persists encrypted ownership and rejects stale writes', async () => {
    expect(peer.authorizations).toEqual([]);
    expect(approval).not.toHaveProperty('sealedCredentials');
    const stored = await approvals.get(owner, approval.id);
    expect(stored?.sealedCredentials).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(await approvals.get(other, approval.id)).toBeNull();
    expect(await (await SqliteApplicationMcpApprovals.open(db)).get(owner, approval.id)).toEqual(
      stored
    );
    await expect(mcp.configure(owner, installation.id, 'knowledge', config())).rejects.toThrow(
      'app_conflict'
    );
    await expect(mcp.configuration(other, installation.id, 'knowledge')).rejects.toThrow(
      'app_not_found'
    );
    await expect(approvals.save(stored!, null)).rejects.toThrow('approval_conflict');
  });
  it('discovers only declared and approved tools without granting invocation', async () => {
    const admitted = await bind();
    expect(peer.lists).toBeGreaterThan(0);
    expect(peer.calls).toEqual([]);
    expect(admitted.revision.bindings.map((entry) => entry.exportName).sort()).toEqual([
      'echo',
      'whoami'
    ]);
    expect(
      admitted.revision.capabilities.every(
        (entry) => entry.availability.state === 'authorization-required'
      )
    ).toBe(true);
    await expect(
      mcp.call({ invocation: await invocation(), toolName: 'echo', arguments: { value: 'hello' } })
    ).rejects.toThrow();
    expect(peer.calls).toEqual([]);
  });
  it('discovers tools before selecting them, preserves credentials, and does not grant invocation access', async () => {
    const original = (await service.catalog.getVersion(
      owner,
      installation.appId,
      installation.requestedVersionId
    ))!;
    const definition = structuredClone(original.definition);
    definition.version = '2.0.0';
    definition.capabilities = [
      {
        key: 'knowledge-tools',
        kind: 'discovery',
        component: 'knowledge',
        exports: { mode: 'discover' }
      }
    ];
    const version = await service.appendVersion(owner, installation.appId, {
      files: [
        {
          path: 'app.yaml',
          base64: Buffer.from(serializeAppDefinitionYaml(definition)).toString('base64')
        }
      ]
    });
    const app = (await service.catalog.get(owner, installation.appId))!;
    await service.catalog.publish(owner, app.id, version.id, app.publication.revision);
    installation = await service.changeInstallationVersion(
      owner,
      installation.id,
      installation.controlRevision,
      version.id,
      {}
    );
    approval = await mcp.configure(owner, installation.id, 'knowledge', {
      ...config(),
      expectedRevision: approval.revision,
      tools: []
    });
    const empty = await bind();
    expect(empty.revision.capabilities).toEqual([]);
    const catalog = await mcp.toolCatalog(owner, installation.id, 'knowledge');
    expect(catalog.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['echo', 'whoami', 'unapproved'])
    );
    await expect(mcp.toolCatalog(other, installation.id, 'knowledge')).rejects.toThrow(
      'app_not_found'
    );
    await expect(
      mcp.selectTools(
        owner,
        installation.id,
        'knowledge',
        installation.controlRevision,
        approval.revision,
        ['invented']
      )
    ).rejects.toThrow('app_invalid');
    await expect(
      mcp.selectTools(
        owner,
        installation.id,
        'knowledge',
        installation.controlRevision,
        approval.revision + 1,
        ['echo']
      )
    ).rejects.toThrow('app_conflict');
    const originalId = approval.id;
    approval = await mcp.selectTools(
      owner,
      installation.id,
      'knowledge',
      installation.controlRevision,
      approval.revision,
      ['echo']
    );
    expect(approval.id).toBe(originalId);
    expect(JSON.stringify(approval)).not.toContain(secret);
    const selected = await bind();
    expect(selected.revision.bindings.map((binding) => binding.exportName)).toEqual(['echo']);
    expect(peer.authorization()).toBe(secret);
    await expect(
      mcp.call({ invocation: await invocation(), toolName: 'echo', arguments: { value: 'no' } })
    ).rejects.toThrow();
    expect(peer.calls).toEqual([]);
  });
  it('validates schemas, persists replay and redacts the actual connection credential', async () => {
    await bind();
    allowed = true;
    const input = {
      invocation: await invocation(),
      toolName: 'echo',
      arguments: { value: 'hello' }
    };
    const result = await mcp.call(input);
    expect(result.record.state).toBe('succeeded');
    expect((await mcp.call(input)).record).toEqual(result.record);
    expect(peer.calls).toHaveLength(1);
    expect(
      (
        await mcp.call({
          invocation: await invocation(),
          toolName: 'echo',
          arguments: { value: 4 }
        })
      ).record.failure
    ).toBe('invalid_arguments');
    expect(peer.calls).toHaveLength(1);
    const identity = { invocation: await invocation('whoami'), toolName: 'whoami', arguments: {} };
    expect(JSON.stringify(await mcp.call(identity))).not.toContain(secret);
    expect(JSON.stringify(await mcp.call(identity))).not.toContain(secret);
    expect(peer.authorization()).toBe(secret);
  });
  it('rejects mismatched capability and ambiguous old plugin pins before tool dispatch', async () => {
    await bind();
    allowed = true;
    const original = await invocation();
    const mismatched = structuredClone(original);
    if (mismatched.tool?.application?.kind === 'invocation')
      mismatched.tool.application.capabilityId = newEntityId();
    await expect(
      mcp.call({ invocation: mismatched, toolName: 'echo', arguments: { value: 'no' } })
    ).rejects.toThrow();
    const ambiguous: InvocationContext = {
      ...original,
      tool: {
        ...original.tool!,
        plugin: {
          installationId: installation.id,
          installationControlVersion: 1,
          packageKey: 'old',
          packageVersion: '1',
          packageDigest: 'sha256:old'
        }
      }
    };
    await expect(
      mcp.call({ invocation: ambiguous, toolName: 'echo', arguments: { value: 'no' } })
    ).rejects.toThrow();
    expect(peer.calls).toEqual([]);
  });
  it('refuses catalog drift before sending tools/call and withdraws readiness', async () => {
    await bind();
    allowed = true;
    const input = {
      invocation: await invocation(),
      toolName: 'echo',
      arguments: { value: 'hello' }
    };
    peer.catalog = [
      { name: 'echo', inputSchema: { type: 'object', properties: { changed: { type: 'number' } } } }
    ];
    const result = await mcp.call(input);
    expect(result.record.failure).toBe('application_catalog_changed');
    expect(peer.calls).toEqual([]);
    await expect(service.admitted(owner, 'example.knowledge')).rejects.toThrow();
    await service.heartbeat();
    expect(await service.admitted(owner, 'example.knowledge')).toBeNull();
  });
  it('revokes the connection and refuses previously captured calls', async () => {
    await bind();
    allowed = true;
    const input = {
      invocation: await invocation(),
      toolName: 'echo',
      arguments: { value: 'hello' }
    };
    await mcp.revoke(owner, installation.id, 'knowledge', approval.revision);
    expect((await service.connectionBindings(owner, installation.id))[0]?.state).toBe('revoked');
    await expect(service.admitted(owner, 'example.knowledge')).rejects.toThrow();
    await service.heartbeat();
    expect(await service.admitted(owner, 'example.knowledge')).toBeNull();
    await expect(mcp.call(input)).rejects.toThrow();
    expect(peer.calls).toEqual([]);
  });
  it('requires explicit private-network and executable approval', async () => {
    approval = await mcp.configure(owner, installation.id, 'knowledge', {
      ...config(),
      expectedRevision: approval.revision,
      transport: { ...config().transport, allowPrivateNetwork: false }
    });
    const failed = await service.bindConnection(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'knowledge-service',
      authority: { service: 'keeco.mcp', reference: approval.id },
      configuration: {}
    });
    expect(failed.observedState).toBe('failed');
    expect(peer.authorizations).toEqual([]);
    await expect(
      mcp.configure(owner, installation.id, 'knowledge', {
        ...config(),
        expectedInstallationRevision: failed.controlRevision,
        expectedRevision: approval.revision,
        transport: {
          kind: 'stdio',
          executableId: 'unregistered',
          isolationProfile: 'operator-approved'
        }
      })
    ).rejects.toThrow('app_unavailable');
  });
  it('does not commit a late discovered catalog after disable', async () => {
    let release!: () => void;
    peer.listGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const loading = service.bindConnection(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'knowledge-service',
      authority: { service: 'keeco.mcp', reference: approval.id },
      configuration: {}
    });
    const completed = loading.catch((error: unknown) => error);
    try {
      await until(() => peer.lists > 0);
      const current = (await service.installations.get(owner, installation.id))!;
      // Control persistence invalidates the preparation lease before a delayed peer responds.
      await service.installations.control(owner, installation.id, {
        expectedRevision: current.controlRevision,
        action: 'disable'
      });
    } finally {
      release();
    }
    await completed;
    expect((await service.installations.get(owner, installation.id))?.effective).toBeNull();
    expect(await service.admitted(owner, 'example.knowledge')).toBeNull();
    expect(peer.calls).toEqual([]);
  });
  it('rechecks the installation after an asynchronous invocation permission decision', async () => {
    await bind();
    allowed = true;
    const input = {
      invocation: await invocation(),
      toolName: 'echo',
      arguments: { value: 'late' }
    };
    let release!: () => void;
    authorizationGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      authorizationEntered = resolve;
    });
    const result = mcp.call(input).catch((error: unknown) => error);
    try {
      await entered;
      await service.installations.control(owner, installation.id, {
        expectedRevision: installation.controlRevision,
        action: 'disable'
      });
    } finally {
      release();
    }
    expect(await result).toBeInstanceOf(Error);
    expect(peer.calls).toEqual([]);
  });
  it('resolves real discovered capabilities into a canonical session binding', async () => {
    const admitted = await bind();
    const selected = admitted.revision.bindings.find((entry) => entry.exportName === 'echo')!;
    const actor: ExecutionPrincipal = {
      tenantId: principal.tenantId,
      workspaceId: principal.workspaceId,
      subject: { kind: 'user', id: principal.subjectId },
      source: principal.source,
      delegatedBy: null
    };
    const authority = new ApplicationSessionAuthority({
      applications: service,
      owner: async (current) => (current.subject.id === principal.subjectId ? owner : null),
      authorize: async () => allowed
    });
    const selections = [
      {
        installationId: installation.id,
        revisionId: admitted.revision.id,
        capabilityIds: [selected.capabilityId]
      }
    ];
    await expect(authority.resolve(actor, selections)).rejects.toThrow(
      'application_permission_required'
    );
    allowed = true;
    const tools = await authority.resolve(actor, selections);
    expect(tools[0]?.plugin).toBeNull();
    expect(tools[0]?.operations).toEqual(['echo']);
    await expect(
      authority.resolve({ ...actor, subject: { kind: 'user', id: newEntityId() } }, selections)
    ).rejects.toThrow('application_owner_required');
    await expect(
      authority.resolve(actor, [{ ...selections[0]!, revisionId: newEntityId() }])
    ).rejects.toThrow('application_capability_unavailable');
    const binding = buildExecutionBinding({
      principal: actor,
      agent: null,
      model: null,
      tools,
      skills: [],
      budget: { maxCalls: 4, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const call = invocationOf(
      {
        run: {
          id: newEntityId(),
          binding,
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId
        },
        call: { id: newEntityId() },
        command: { capabilityId: tools[0]!.capability }
      },
      { id: newEntityId(), generation: 1 }
    );
    expect(
      (await mcp.call({ invocation: call, toolName: 'echo', arguments: { value: 'bound' } })).record
        .state
    ).toBe('succeeded');
    await authority.withCommitGuard(actor, tools, async () => {
      await db.transaction([
        {
          sql: 'SELECT id FROM application_installations WHERE id=?',
          params: [installation.id],
          expectRows: 1
        }
      ]);
    });
    await expect(
      authority.revalidate(actor, { ...tools[0]!, operations: ['unapproved'] })
    ).rejects.toThrow('application_binding_changed');
    allowed = false;
    await expect(authority.revalidate(actor, tools[0]!)).rejects.toThrow(
      'application_permission_required'
    );
    expect(peer.calls).toHaveLength(1);
  });
  it('invalidates captured calls on installation disable', async () => {
    await bind();
    allowed = true;
    const input = {
      invocation: await invocation(),
      toolName: 'echo',
      arguments: { value: 'hello' }
    };
    await service.controlInstallation(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      action: 'disable'
    });
    await expect(mcp.call(input)).rejects.toThrow();
    expect(peer.calls).toEqual([]);
  });
});
