import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { newEntityId } from '@keeco/ids';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import {
  buildExecutionBinding,
  executorSealFacts,
  PgMirroringSessionLedgerQueries,
  SqliteRunStore
} from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  applicationPolicyCapability
} from '@keeco/execution-plane';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { withNativeToolDispatch } from '../packages/execution-plane/dist/harness/tool-dispatch-reference.js';
import { createRunToolApprovalPolicyCore } from '../packages/execution-plane/src/harness/approval-core.js';
import { ApplicationHostExecution } from '../apps/api/src/application-host-execution.js';
import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';
import { applicationInvocationScope } from '../apps/api/src/application-invocation-scope.js';
import { SqliteApplicationPermissionDeclarations } from '../packages/execution-plane/src/application-permission-declarations.js';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['todos', 'notifications', 'files', 'files-write', 'documents'] as const)(
  'executes selected app.yaml %s through original dispatch and business policy',
  async (scenario) => {
    const service = scenario === 'files-write' ? 'files' : scenario;
    const writes = scenario === 'todos' || scenario === 'files-write' || scenario === 'documents';
    const operation =
      service === 'todos' || service === 'documents'
        ? 'create'
        : scenario === 'files-write'
          ? 'manage'
          : 'list';
    const business =
      service === 'documents'
        ? 'office.create'
        : service === 'todos'
          ? 'todos.create'
          : service === 'files'
            ? scenario === 'files-write'
              ? 'files.manage'
              : 'files.list'
            : 'notifications.read';
    const sideEffect =
      service === 'todos' || service === 'documents'
        ? ('idempotent' as const)
        : scenario === 'files-write'
          ? ('external-unknown' as const)
          : ('none' as const);
    const root = await mkdtemp(join(tmpdir(), 'keeco-app-connections-local-'));
    const key = randomBytes(32);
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
      const applications = host.runtime.context.appStore.applications;
      const actor = { kind: 'local-owner' as const, id: boot.owner.ownerId };
      const item = (await applications.browse(actor)).find(
        (row) => row.app.key === `keeco.${service}`
      )!;
      const { app, version } = item;
      if (scenario === 'files') {
        const seeded = await post('/api/v1/files/operations', {
          action: 'create-file',
          parentId: null,
          name: 'canonical app.yaml.md'
        });
        expect(seeded.statusCode, seeded.body).toBe(200);
      }
      // Keep the default instance: explicit selection must not fall back to an ambiguous default.
      const requested = await post('/api/v1/applications/installations', {
        requestKey: `second-${service}-instance`,
        appId: app.id,
        versionId: version.id,
        configuration: {}
      });
      expect(requested.statusCode, requested.body).toBe(202);
      const installation = requested.json();
      expect(installation.observedState, JSON.stringify(installation.failure)).toBe('ready');
      const path = `/api/v1/applications/installations/${installation.id}`;
      const discovered = await get(path + '/capabilities');
      expect(discovered.statusCode, discovered.body).toBe(200);
      // Open the existing lazy binding authority; this does not issue a model request.
      expect(await host.runtime.context.personalLocalRuns!.agent()).toBeTruthy();
      const cap = discovered.json().find((entry: { key: string }) => entry.key === operation);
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
      if (service === 'notifications') {
        const seed = new NotificationService(await SqliteNotificationStore.open(db));
        const event = {
          tenantId: owner.tenantId,
          userId: owner.userId,
          title: 'canonical app.yaml',
          body: 'owner notification',
          level: 'info',
          actionLabel: '',
          actionRoute: ''
        };
        await seed.create({ ...event, sourceKey: 'selected-app-owner' });
      }
      const proof = await (
        await SqliteAuthorityCeilingSource.open(db)
      ).ceiling({
        subject: { kind: 'local-owner', ownerId: owner.ownerId },
        workspaceId: 'personal'
      });
      if (!proof.ok || !proof.facts.localOwnerAuthentication)
        throw new Error('owner proof missing');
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
      const resolver = new ApplicationHostExecution({
        applications,
        invocation: () => {
          throw new Error('metadata resolution must not execute');
        },
        todos: () => undefined,
        notifications: () => undefined,
        files: () => undefined,
        documents: () => host.runtime.context.office,
        owner: async () => null
      });
      expect(resolver.resolve(source)).toMatchObject({ capability: business, sideEffect });
      if (service === 'documents')
        expect(definition!.description).toContain('Office creates managed documents');
      const wrongSchema = structuredClone(source);
      wrongSchema.capability.inputSchema = { type: 'object' };
      expect(resolver.resolve(wrongSchema)).toBeNull();
      const wrongExport = structuredClone(source);
      wrongExport.binding.exportName = 'unregistered';
      expect(resolver.resolve(wrongExport)).toBeNull();
      const wrongPermission = structuredClone(source);
      wrongPermission.version.definition.permissions = [];
      expect(resolver.resolve(wrongPermission)).toBeNull();
      const wrongKind = structuredClone(source);
      wrongKind.version.definition.kind = 'external';
      expect(resolver.resolve(wrongKind)).toBeNull();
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
            operations: [operation],
            ...executorSealFacts([], ApplicationSessionAuthority.capability(source, sideEffect)),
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
        content: { text: 'Test the approved todo tool' },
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
        callId: 'tool:app-create',
        attemptId: newEntityId(),
        generation: run.leaseGeneration,
        bindingDigest: binding.closureDigest
      };
      const args =
        service === 'documents'
          ? { arguments: { title: 'canonical app.yaml', format: 'text' } }
          : service === 'todos'
            ? { title: 'canonical app.yaml' }
            : service === 'files'
              ? scenario === 'files-write'
                ? {
                    operation: {
                      action: 'create-file',
                      parentId: null,
                      name: 'canonical app.yaml.md'
                    }
                  }
                : {}
              : { limit: 10 };
      const permissions = new CapabilityPermissions(
        await SqliteCapabilityPermissionStorage.open(db, store),
        () => host.runtime.harness.capabilityCatalog.list()
      );
      const scopes = applicationInvocationScope(applications);
      const selectedScope = await scopes.current(run, capability);
      expect(selectedScope?.installationId).toBe(installation.id);
      if (scenario === 'todos') {
        // Identical products do not make their installation/version pins interchangeable.
        for (const field of [
          'installationId',
          'revisionId',
          'versionId',
          'componentKey'
        ] as const) {
          const changed = structuredClone(run);
          changed.binding!.tools[0]!.application![field] = newEntityId();
          expect(await scopes.current(changed, capability)).toBeNull();
        }
        const changedExport = {
          ...run,
          binding: {
            ...run.binding!,
            tools: run.binding!.tools.map((tool) => ({ ...tool, operations: ['remove'] }))
          }
        };
        expect(await scopes.current(changedExport, capability)).toBeNull();
        expect(
          await scopes.current(run, capability, { ...selectedScope!, ownerId: newEntityId() })
        ).toBeNull();
        await expect(
          scopes.predicates(capability, { ...selectedScope!, controlRevision: -1 })
        ).rejects.toThrow('application_installation_stale');
      }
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
          callId: 'app-create',
          capabilityId: capability,
          toolName: capability,
          toolSchema: definition!.parameters,
          arguments: args,
          sideEffect,
          signal: new AbortController().signal
        })
      ).toMatchObject({ kind: 'allow' });
      const declared = (await declarations.list(owner.ownerId, 'builtin:assistant')).find(
        (entry) => entry.runId === runId && entry.callId === reference.callId
      );
      expect(declared).toMatchObject({
        capability,
        scope: {
          installationId: installation.id,
          revisionId: cap.installationRevisionId,
          versionId: version.id
        }
      });
      await expect(
        permissions.assertCall(run, capability, { ...args, substituted: true }, 'app-create')
      ).rejects.toThrow('application_call_declaration_required');
      if (scenario === 'todos') {
        await expect(
          declarations.declare(
            { ...reference, kind: 'native-tool-preparation', writerFence: 'wrong' },
            run,
            host.runtime.harness.capabilityCatalog.list().find((entry) => entry.id === capability)!,
            args,
            offer
          )
        ).rejects.toThrow();
        expect(
          (await declarations.list(owner.ownerId, 'builtin:assistant')).filter(
            (entry) => entry.runId === runId
          )
        ).toHaveLength(1);
      }
      expect(
        (
          await db.query(
            'SELECT call_id,basis FROM capability_authorization_records WHERE run_id=?',
            [runId]
          )
        ).rows
      ).toEqual([{ call_id: 'app-create', basis: 'task-full-access' }]);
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
            sideEffect,
            schemaDigest:
              'sha256:' +
              createHash('sha256').update(JSON.stringify(definition!.parameters)).digest('hex')
          }
        })
      ).toMatchObject({ state: 'new' });
      const execution = {
        name: capability,
        callId: 'app-create',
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
          definition!.execute({ title: 'substituted' }, execution)
        )
      ).rejects.toThrow('application_dispatch_invalid');
      const count = async () =>
        (
          await db.query(
            scenario === 'documents'
              ? 'SELECT count(*) AS n FROM local_document_states'
              : scenario === 'files-write'
                ? 'SELECT count(*) AS n FROM file_command_receipts'
                : 'SELECT count(*) AS n FROM personal_todos'
          )
        ).rows[0]!.n;
      expect(await count()).toBe(0);
      const policy = `/api/v1/applications/${app.id}/permissions`;
      const setPolicy = async (mode: string) => {
        const current = (await get(policy))
          .json()
          .capabilities.find((c: { id: string }) => c.id === applicationPolicyCapability(business));
        const changed = await post(policy + '/mode', {
          capability: applicationPolicyCapability(business),
          revision: current.settingsRevision,
          definitionDigest: current.definitionDigest,
          mode
        });
        expect(changed.statusCode, changed.body).toBe(200);
      };
      await setPolicy('deny');
      await expect(
        withNativeToolDispatch(execution, reference, () => definition!.execute(args, execution))
      ).rejects.toThrow();
      expect(await count()).toBe(0);
      await setPolicy('allow');
      const result = await withNativeToolDispatch(execution, reference, () =>
        definition!.execute(args, execution)
      );
      if (scenario === 'files-write') expect(result).toHaveProperty('id');
      else {
        expect(JSON.stringify(result)).toContain('canonical app.yaml');
      }
      expect(await store.readNativeToolDispatch(reference)).toMatchObject({
        capabilityId: capability,
        sideEffect
      });
      expect(await count()).toBe(writes ? 1 : 0);
      await withNativeToolDispatch(execution, reference, () =>
        definition!.execute(args, execution)
      );
      expect(await count()).toBe(writes ? 1 : 0);
      await applications.controlInstallation(actor, installation.id, {
        action: 'disable',
        expectedRevision: installation.controlRevision
      });
      await expect(
        withNativeToolDispatch(execution, reference, () => definition!.execute(args, execution))
      ).rejects.toThrow();
      expect(await count()).toBe(writes ? 1 : 0);
      registered.mockRestore();
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  45000
);
