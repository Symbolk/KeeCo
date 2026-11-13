import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import {
  buildExecutionBinding,
  executorSealFacts,
  PgMirroringSessionLedgerQueries,
  SqliteRunStore
} from '@keeco/agent-runtime';
import { CapabilityPermissions, SqliteCapabilityPermissionStorage } from '@keeco/execution-plane';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { withNativeToolDispatch } from '../packages/execution-plane/dist/harness/tool-dispatch-reference.js';
import { createRunToolApprovalPolicyCore } from '../packages/execution-plane/src/harness/approval-core.js';
import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';
import { applicationInvocationScope } from '../apps/api/src/application-invocation-scope.js';
import { SqliteApplicationPermissionDeclarations } from '../packages/execution-plane/src/application-permission-declarations.js';
import { configSchema } from '@keeco/config';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('admits app.yaml and invokes MCP through production registration, authorization and the original native ledger', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-app-connections-local-'));
  const key = randomBytes(32);
  const peer = await loopbackPeer();
  const host = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_app_connections'
      },
      runtime: { workspaceId: 'personal' },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'isolated',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  try {
    const registered = vi.spyOn(host.runtime.harness, 'registerCapabilityTools');
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_app_connections=${boot.token}`
    };
    const post = (url: string, payload: Record<string, unknown>) =>
      host.app.inject({ method: 'POST', url, headers, payload });
    const get = (url: string) => host.app.inject({ url, headers });
    const yaml = (
      await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url), 'utf8')
    ).replace('names: [search]', 'names: [echo]');
    const quick = await post('/api/v1/applications/imports/mcp', { name: 'Quick service' });
    expect(quick.statusCode, quick.body).toBe(200);
    const quickInspect = await post('/api/v1/applications/packages/inspect', quick.json());
    expect(quickInspect.statusCode, quickInspect.body).toBe(200);
    expect(quickInspect.json().capabilities[0].exports.mode).toBe('discover');
    const skill = await post('/api/v1/applications/imports/skill', {
      version: '1.0.0',
      package: {
        files: [
          {
            path: 'SKILL.md',
            base64: Buffer.from(
              '---\nname: research\ndescription: Read supplied references\n---\nUse references.'
            ).toString('base64')
          }
        ]
      }
    });
    expect(skill.statusCode, skill.body).toBe(200);
    expect((await post('/api/v1/applications/packages/inspect', skill.json())).statusCode).toBe(
      200
    );
    const incompatible = await post('/api/v1/applications/packages/inspect', {
      files: [
        {
          path: 'app.yaml',
          base64: Buffer.from(yaml.replace('kind: external', 'kind: builtin')).toString('base64')
        }
      ]
    });
    expect(incompatible.statusCode, incompatible.body).toBe(400);
    expect(incompatible.body).toContain('本地导入仅接受外部应用');
    const created = await post('/api/v1/applications', {
      visibility: 'owner',
      package: { files: [{ path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') }] }
    });
    expect(created.statusCode, created.body).toBe(201);
    const { app, version } = created.json();
    const published = await post(`/api/v1/applications/${app.id}/publish`, {
      versionId: version.id,
      expectedRevision: app.publication.revision
    });
    expect(published.statusCode, published.body).toBe(200);
    const requested = await post('/api/v1/applications/installations', {
      requestKey: 'test-mcp-package',
      appId: app.id,
      versionId: version.id,
      configuration: {}
    });
    expect(requested.statusCode, requested.body).toBe(202);
    const installation = requested.json();
    expect(installation.failure.code).toBe('connection-required');
    const path = `/api/v1/applications/installations/${installation.id}`;
    expect((await get(path + '/mcp/knowledge')).json()).toBeNull();
    expect((await get(path + '/capabilities')).json()).toEqual([]);
    const options = await get(path + '/mcp/knowledge/options');
    expect(options.statusCode, options.body).toBe(200);
    expect(options.json()).toEqual({ programs: [] });
    const inspected = await post(path + '/mcp/knowledge/inspect', {
      url: peer.url,
      expectedInstallationRevision: installation.controlRevision
    });
    expect(inspected.statusCode, inspected.body).toBe(200);
    expect(inspected.json()).toEqual({
      url: peer.url,
      addresses: ['127.0.0.1'],
      privateNetwork: true
    });
    expect(peer.authorizations).toHaveLength(0);
    expect(peer.lists).toBe(0);
    expect(peer.calls).toHaveLength(0);
    expect(
      (
        await post(path + '/mcp/knowledge/inspect', {
          url: peer.url,
          expectedInstallationRevision: installation.controlRevision + 1
        })
      ).statusCode
    ).toBe(409);
    const configured = await post(path + '/mcp/knowledge', {
      expectedInstallationRevision: installation.controlRevision,
      expectedRevision: null,
      transport: {
        kind: 'http',
        url: peer.url,
        addresses: ['127.0.0.1'],
        allowPrivateNetwork: true
      },
      profile: '2026-07-28',
      tools: ['echo'],
      credentials: {}
    });
    expect(configured.statusCode, configured.body).toBe(200);
    expect(configured.json()).not.toHaveProperty('sealedCredentials');
    expect(peer.authorizations).toHaveLength(0);
    const bound = await post(path + '/connections', {
      expectedRevision: installation.controlRevision,
      key: 'knowledge-service',
      authority: { service: 'keeco.mcp', reference: configured.json().id },
      configuration: {}
    });
    expect(bound.statusCode, bound.body).toBe(200);
    expect(bound.json().observedState, JSON.stringify(bound.json().failure)).toBe('ready');
    expect(peer.lists).toBeGreaterThan(0);
    expect(peer.calls).toHaveLength(0);
    const discovered = await get(path + '/capabilities');
    expect(discovered.statusCode, discovered.body).toBe(200);
    expect(discovered.json()).toHaveLength(1);
    expect(discovered.json()[0]).toMatchObject({
      installationId: installation.id,
      availability: { state: 'authorization-required' }
    });
    expect(discovered.json()[0]).not.toHaveProperty('componentKey');
    expect(discovered.json()[0]).not.toHaveProperty('sealedCredentials');
    const applications = host.runtime.context.appStore.applications;
    const actor = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const admitted = await applications.admitted(actor, 'example.knowledge');
    expect(admitted?.revision.bindings.map((binding) => binding.exportName)).toEqual(['echo']);
    expect(admitted?.revision.capabilities[0]?.availability.state).toBe('authorization-required');
    // Exercise the production registration with a real persisted native dispatch.
    // This is a protocol/authorization test, with no model request or model acceptance claim.
    const cap = discovered.json()[0];
    const capability = `app.${cap.id}`;
    let definition: ToolDefinition | undefined;
    await expect
      .poll(
        () => {
          definition = registered.mock.calls
            .flatMap(([items]) => [...items])
            .find((item) => item.name === capability);
          return !!definition;
        },
        { timeout: 15000 }
      )
      .toBe(true);
    const db = host.runtime.context.sqliteDatabase;
    const store = await SqliteRunStore.open(db, {
      sessions: new PgMirroringSessionLedgerQueries(db)
    });
    const owner = (await host.owners.current())!;
    const proof = await (
      await SqliteAuthorityCeilingSource.open(db)
    ).ceiling({
      subject: { kind: 'local-owner', ownerId: owner.ownerId },
      workspaceId: 'personal'
    });
    if (!proof.ok || !proof.facts.localOwnerAuthentication) throw new Error('owner proof missing');
    const principal = {
      tenantId: owner.tenantId,
      workspaceId: 'personal',
      subject: { kind: 'user' as const, id: owner.userId },
      source: 'trusted-local' as const,
      delegatedBy: null,
      localOwnerAuthentication: proof.facts.localOwnerAuthentication
    };
    const source = (await applications.resolveCapability(
      actor,
      installation.id,
      cap.installationRevisionId,
      cap.id
    ))!;
    const budget = { maxCalls: 10, maxAttemptsPerCall: 2, runDeadlineMs: 60000 };
    const binding = buildExecutionBinding({
      principal,
      agent: null,
      model: null,
      skills: [],
      budget,
      tools: [
        {
          capability,
          capabilityVersion: '1',
          plugin: null,
          operations: ['echo'],
          ...executorSealFacts([], ApplicationSessionAuthority.capability(source)),
          applicationDisplay: {
            appId: source.installation.appId,
            name: source.version.definition.meta.name,
            version: source.version.definition.version,
            capabilityTitle: source.capability.title
          },
          application: {
            kind: 'invocation',
            installationId: installation.id,
            versionId: version.id,
            revisionId: cap.installationRevisionId,
            capabilityId: cap.id,
            componentKey: source.binding.componentKey,
            controlRevision: source.installation.controlRevision
          }
        }
      ],
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const admission = host.runtime.context.personalLocalSessions.admission;
    const draft = await admission.createDraft(owner.tenantId, owner.userId, 60000, new Date());
    const accepted = await admission.accept({
      tenantId: owner.tenantId,
      workspaceId: 'personal',
      actor: { type: 'human', id: owner.userId },
      submissionToken: draft.submissionToken,
      payloadDigest: 'isolated-app-mcp',
      kind: 'queue',
      content: { text: 'Test the approved echo tool' },
      now: new Date()
    });
    if (accepted.outcome !== 'accepted') throw new Error('session admission failed');
    const runId = newEntityId();
    await store.submitRun({
      sessionAdmission: {
        sessionId: accepted.sessionId,
        inputId: accepted.inputId,
        stopEpoch: 0,
        role: 'root'
      },
      sessionContext: {
        sessionId: accepted.sessionId,
        sourceInputSeq: accepted.inputSeq,
        policyRevision: 0,
        digest: 'isolated-app-mcp-context',
        sections: []
      },
      runId,
      taskId: newEntityId(),
      tenantId: owner.tenantId,
      workspaceId: 'personal',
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
      approvalMode: 'full_access',
      now: new Date()
    });
    const ledger = new SqliteRunLedgerPort(db),
      runtimeSessionId = newEntityId();
    expect(
      (
        await ledger.claimQueuedRun({
          runId,
          runtimeSessionId,
          tenantId: owner.tenantId,
          workspaceId: 'personal',
          conversationId: newEntityId(),
          publicationId: 'isolated',
          generationId: 'isolated',
          createdAt: new Date().toISOString()
        })
      ).claimed
    ).toBe(true);
    const ownership = (await ledger.resolveRunForSession(runtimeSessionId))!;
    const run = (await store.getRun(runId))!;
    const reference = {
      kind: 'native-tool' as const,
      runId,
      runtimeSessionId,
      writerFence: ownership.writerFence,
      callId: 'tool:app-echo',
      attemptId: newEntityId(),
      generation: run.leaseGeneration,
      bindingDigest: binding.closureDigest
    };
    const args = { value: 'canonical app.yaml' };
    const permissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, store),
      () => host.runtime.harness.capabilityCatalog.list()
    );
    const scopes = applicationInvocationScope(applications);
    const declarations = await SqliteApplicationPermissionDeclarations.open(
      db,
      store,
      scopes.current
    );
    declarations.bindInstallationPredicates(scopes.predicates);
    const offer = (await permissions.offer(run, capability, args))!;
    await expect(
      permissions.declareApplicationCall(
        { ...reference, kind: 'native-tool-preparation' },
        run,
        capability,
        args,
        offer
      )
    ).rejects.toThrow('application_call_declaration_required');
    permissions.attachApplications(declarations);
    const approve = createRunToolApprovalPolicyCore(
      store,
      { waiver: async () => null },
      permissions
    );
    expect(
      await approve({
        preparation: { ...reference, kind: 'native-tool-preparation' },
        runId,
        tenantId: owner.tenantId,
        callId: 'app-echo',
        capabilityId: capability,
        toolName: capability,
        toolSchema: definition!.parameters,
        arguments: args,
        sideEffect: 'external-unknown',
        signal: new AbortController().signal
      })
    ).toMatchObject({ kind: 'allow' });
    expect(
      (
        await db.query(
          'SELECT call_id,basis FROM capability_authorization_records WHERE run_id=?',
          [runId]
        )
      ).rows
    ).toEqual([{ call_id: 'app-echo', basis: 'task-full-access' }]);
    expect(
      await ledger.beginDispatch({
        ownership,
        callId: reference.callId,
        attemptId: reference.attemptId,
        providerOrTool: capability,
        kind: 'tool',
        intent: {
          executionPin: { capability },
          arguments: args,
          sideEffect: 'external-unknown',
          schemaDigest:
            'sha256:' +
            createHash('sha256').update(JSON.stringify(definition!.parameters)).digest('hex')
        }
      })
    ).toMatchObject({ state: 'new' });
    const execution = {
      name: capability,
      callId: 'app-echo',
      signal: new AbortController().signal,
      agent: { id: runtimeSessionId }
    } as Parameters<ToolDefinition['execute']>[1];
    await expect(definition!.execute(args, execution)).rejects.toThrow(
      'application_native_dispatch_required'
    );
    await expect(
      withNativeToolDispatch(execution, { ...reference, writerFence: 'wrong' }, () =>
        definition!.execute(args, execution)
      )
    ).rejects.toThrow('application_dispatch_invalid');
    await expect(
      withNativeToolDispatch(execution, reference, () =>
        definition!.execute({ value: 'substituted' }, execution)
      )
    ).rejects.toThrow('application_dispatch_invalid');
    expect(peer.calls).toHaveLength(0);
    const changePermission = async (enabled: boolean) => {
      const settings = (await get('/api/v1/account/capability-authorizations?scope=system'))
        .json()
        .capabilities.find((item: { id: string }) => item.id === capability);
      expect(settings).toBeTruthy();
      const updated = await post('/api/v1/account/capability-settings/batch', {
        scope: 'system',
        enabled,
        items: [
          {
            capability,
            revision: settings.settingsRevision,
            definitionDigest: settings.definitionDigest
          }
        ]
      });
      expect(updated.statusCode, updated.body).toBe(200);
    };
    await changePermission(false);
    await expect(
      withNativeToolDispatch(execution, reference, () => definition!.execute(args, execution))
    ).rejects.toThrow('application_permission_required');
    expect(peer.calls).toHaveLength(0);
    await changePermission(true);
    const result = await withNativeToolDispatch(execution, reference, () =>
      definition!.execute(args, execution)
    );
    expect(JSON.stringify(result)).toContain('canonical app.yaml');
    expect(peer.calls).toEqual([{ name: 'echo', arguments: args }]);
    const intents = (await db.query('SELECT facts FROM mcp_intents')).rows.map((row) =>
      JSON.parse(String(row.facts))
    );
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      state: 'succeeded',
      callId: reference.callId,
      attemptId: reference.attemptId
    });
    await withNativeToolDispatch(execution, reference, () => definition!.execute(args, execution));
    expect(peer.calls).toHaveLength(1);
    const revoked = await post(path + '/mcp/knowledge/revoke', {
      expectedRevision: configured.json().revision
    });
    expect(revoked.statusCode, revoked.body).toBe(200);
    expect((await get(path + '/capabilities')).statusCode).toBe(503);
    expect((await get(path + '/connections')).json()[0].state).toBe('revoked');
    await expect(
      withNativeToolDispatch(execution, reference, () => definition!.execute(args, execution))
    ).rejects.toThrow();
    expect(peer.calls).toHaveLength(1);
    const historical = await get(path + '/permission-capabilities');
    expect(historical.statusCode, historical.body).toBe(200);
    expect(
      historical.json().some((entry: { id: string }) => `app.${entry.id}` === capability)
    ).toBe(true);
    const unavailable = (await get('/api/v1/account/capability-authorizations?scope=system'))
      .json()
      .capabilities.find((entry: { id: string }) => entry.id === capability);
    expect(unavailable).toMatchObject({ registered: false, enabled: false });
    const cleared = await post('/api/v1/account/capability-settings/mode', {
      scope: 'system',
      capability,
      mode: 'deny',
      revision: unavailable.settingsRevision,
      definitionDigest: unavailable.definitionDigest
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(cleared.json().changes[0].mode).toBe('deny');
    registered.mockRestore();
  } finally {
    await host.close();
    await peer.close();
    await rm(root, { recursive: true, force: true });
  }
}, 45000);
