import { applicationPermissionScope } from '../apps/api/src/application-permission-scope.js';
import { installationPredicates } from './helpers/local-application-permissions.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import {
  SqliteRunStore,
  PgMirroringSessionLedgerQueries,
  buildExecutionBinding,
  sessionToolEvidence,
  type RunRecord
} from '@keeco/agent-runtime';
import {
  permissionDigest,
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  SessionModelMessages,
  nativeSessionHistoryContext,
  SqliteSessionMessageEvidenceSource,
  type ApplicationDependencyResolver,
  type ApplicationDependencyParent
} from '@keeco/execution-plane';
import { SqliteRunLedgerPort, SqliteRunToolApprovalPort } from '@keeco/plugin-platform';
import {
  SqliteApplicationPermissionDeclarations,
  type ApplicationPermissionScope
} from '@keeco/execution-plane';
import { SessionEvidenceReader, type SessionEvidenceOptions } from '@keeco/execution-plane';
import { dataChatCapabilities } from '@keeco/plugins/builtin/data';
import { agentRuntimeTools, SessionContextService } from '@keeco/plugins/builtin/sessions';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { createLocalSessionMaintenanceSourceValidator } from '../apps/api/src/local-session-compaction.js';

async function fixture(
  dynamic = false,
  recorded?: ApplicationDependencyResolver['recorded'],
  dependencyCount = 1,
  executing?: ApplicationDependencyResolver['executing'],
  history?: {
    resolve?: ApplicationDependencyResolver['historical'];
    maintenance?: ApplicationDependencyResolver['maintenance'];
    capability?: string;
    arguments?: Record<string, unknown>;
    realData?: boolean;
  }
) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-application-dependencies-'));
  const key = randomBytes(32);
  const host = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_dependencies'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      ...(history?.realData ? { runtime: { workspaceId: 'personal' } } : {})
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
    const owner = (await host.owners.current())!,
      db = host.runtime.context.sqliteDatabase,
      apps = host.runtime.context.appStore;
    const rootPermission = async (
      domain: 'data' | 'documents' | 'files',
      capabilities: string[],
      enabled: boolean
    ) => {
      const login = await host.owners.bootstrap({
        ip: '127.0.0.1',
        userAgent: 'isolated-history-root'
      });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `isolated_dependencies=${login.token}`
      };
      const itemId = (await apps.applications.admitted(
        { kind: 'local-owner', id: owner.ownerId },
        `keeco.${domain}`
      ))!.installation.appId;
      const response = await host.app.inject({
        url: `/api/v1/applications/${itemId}/permissions`,
        headers
      });
      expect(response.statusCode, response.body).toBe(200);
      const available = response.json().capabilities as {
        id: string;
        settingsRevision: number;
        definitionDigest: string;
      }[];
      const items = capabilities.map((capability) => {
        const setting = available.find((row) => row.id === capability)!;
        expect(setting, capability).toBeDefined();
        return {
          capability,
          revision: setting.settingsRevision,
          definitionDigest: setting.definitionDigest
        };
      });
      const saved = await host.app.inject({
        method: 'POST',
        url: `/api/v1/applications/${itemId}/permissions/batch`,
        headers,
        payload: { enabled, items }
      });
      expect(saved.statusCode, saved.body).toBe(200);
    };
    const store = await SqliteRunStore.open(
      db,
      history ? { sessions: new PgMirroringSessionLedgerQueries(db) } : undefined
    );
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
    const budget = {
      maxCalls: 10,
      maxAttemptsPerCall: 2,
      runDeadlineMs: dependencyCount > 1 ? 180_000 : 60_000
    };
    const capability = history?.capability ?? (dynamic ? 'data.query' : 'data.ingest');
    const capabilities = [
      capability,
      'project.files.read',
      ...(history?.realData ? ['agent.result'] : [])
    ];
    if (history?.realData)
      await expect
        .poll(
          async () =>
            !!(await apps.applications.admitted(
              { kind: 'local-owner', id: owner.ownerId },
              'keeco.data'
            ))
        )
        .toBe(true);
    const composition = history?.realData
      ? await host.runtime.context.dataApplicationHost.service.compose(principal, {
          cordis: { sourceNamespace: 'keeco-data', packageKey: 'keeco-data' },
          operations: [capability]
        })
      : undefined;
    const binding = buildExecutionBinding({
      principal,
      agent: null,
      model: null,
      skills: [],
      budget,
      tools: capabilities.map((capability) => ({
        capability,
        capabilityVersion: '1.0.0',
        plugin: null,
        operations: []
      })),
      ...(composition ? { pluginComposition: composition.composition } : {}),
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const runId = newEntityId();
    const sessions = host.runtime.context.personalLocalSessions;
    const admit = async (sessionId?: string) => {
      const draft = await sessions.admission.createDraft(
        owner.tenantId,
        owner.userId,
        60000,
        new Date()
      );
      const accepted = await sessions.admission.accept({
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        actor: { type: 'human', id: owner.userId },
        submissionToken: draft.submissionToken,
        payloadDigest: draft.submissionToken,
        ...(sessionId ? { sessionId } : {}),
        kind: 'queue',
        content: { text: 'Read original source evidence' },
        now: new Date()
      });
      if (accepted.outcome !== 'accepted')
        throw new Error(`session admission: ${accepted.outcome}`);
      return accepted;
    };
    const session = history ? await admit() : undefined;
    await store.submitRun({
      ...(session
        ? {
            sessionAdmission: {
              sessionId: session.sessionId,
              inputId: session.inputId,
              stopEpoch: 0,
              role: 'root' as const
            },
            sessionContext: {
              sessionId: session.sessionId,
              sourceInputSeq: session.inputSeq,
              policyRevision: 0,
              digest: 'isolated-original-history',
              sections: []
            }
          }
        : {}),
      runId,
      taskId: newEntityId(),
      tenantId: owner.tenantId,
      workspaceId: 'personal',
      authority: 'isolated',
      idempotencyKey: runId,
      idempotencyDigest: runId,
      prompt: '',
      tools: capabilities,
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
    const ownership = (await ledger.resolveRunForSession(runtimeSessionId))!,
      run = (await store.getRun(runId))!;
    await expect
      .poll(
        async () =>
          !!(await apps.applications.admitted(
            { kind: 'local-owner', id: owner.ownerId },
            'keeco.data'
          ))
      )
      .toBe(true);
    await expect.poll(async () => !!(await apps.projectsHost!.admitted())).toBe(true);
    const data = (await apps.applications.admitted(
        { kind: 'local-owner', id: owner.ownerId },
        'keeco.data'
      ))!,
      projects = (await apps.projectsHost!.admitted())!;
    await db.query('CREATE TABLE test_dependency_source(revision INTEGER NOT NULL)');
    await db.query('INSERT INTO test_dependency_source VALUES (1)');
    const dataScope = applicationPermissionScope(
      apps.applications,
      'keeco.data',
      history?.realData ? '本机资料与数据' : 'data'
    );
    const currentApplicationScope = async (
      capability: string,
      retained?: ApplicationPermissionScope
    ) => {
      if (capability.startsWith('data.'))
        return dataScope.current(owner.ownerId, capability, retained);
      const live =
        dependencyCount > 1
          ? await apps.installations.get(
              { kind: 'local-owner', id: owner.ownerId },
              projects.installation.id
            )
          : null;
      const current =
        dependencyCount > 1
          ? live?.admissionOpen && live.effectiveRevisionId === projects.revision.id
            ? { ...projects, installation: live }
            : null
          : await apps.projectsHost!.admitted();
      const result = current
        ? {
            ownerId: owner.ownerId,
            installationId: current.installation.id,
            revisionId: current.revision.id,
            versionId: current.plan.versionId,
            controlRevision: current.installation.controlRevision,
            destination: history?.realData ? '本机项目与代码' : 'projects'
          }
        : null;
      if (!retained) return result;
      return result &&
        retained.ownerId === result.ownerId &&
        retained.installationId === result.installationId &&
        retained.destination === result.destination &&
        (await apps.projectsHost!.retains(capability, retained))
        ? retained
        : null;
    };
    const declarations = await SqliteApplicationPermissionDeclarations.open(
      db,
      store,
      async (_run, capability, retained) => currentApplicationScope(capability, retained),
      [
        { ownerId: owner.ownerId, itemId: data.installation.appId, domain: 'data' },
        { ownerId: owner.ownerId, itemId: projects.installation.itemId, domain: 'projects' }
      ],
      dynamic || history?.resolve || history?.maintenance
        ? Object.assign(
            async (_run: Parameters<ApplicationDependencyResolver>[0], requested: string) => {
              if (!dynamic || requested !== 'data.query') return null;
              const revision = Number(
                (await db.query('SELECT revision FROM test_dependency_source')).rows[0]!.revision
              );
              return {
                dependencies: Array.from({ length: dependencyCount }, (_, index) => ({
                  capability: 'project.files.read',
                  arguments: {
                    path: dependencyCount === 1 ? 'reports/input.csv' : `reports/input-${index}.csv`
                  }
                })),
                sourceDigest: createHash('sha256').update(String(revision)).digest('hex'),
                withRead: <T>(task: () => Promise<T>) =>
                  db.withReadConsumerGuard(() =>
                    db.withCommitGuard(
                      [
                        {
                          sql: 'SELECT 1 FROM test_dependency_source WHERE revision=?',
                          params: [revision],
                          expectRows: 1,
                          beforeCommit: true
                        }
                      ],
                      task
                    )
                  )
              };
            },
            recorded ? { recorded } : {},
            executing ? { executing } : {},
            history?.resolve ? { historical: history.resolve } : {},
            history?.maintenance ? { maintenance: history.maintenance } : {}
          )
        : undefined,
      history?.maintenance
        ? async (_request, capability, retained) => currentApplicationScope(capability, retained)
        : undefined
    );
    declarations.bindInstallationPredicates((capability, scope) =>
      capability.startsWith('data.')
        ? dataScope.predicates(capability, scope)
        : installationPredicates(apps.installations)(capability, scope)
    );
    const catalog = [
      ...host.runtime.harness.capabilityCatalog.list(),
      ...dataChatCapabilities
        .map((c) => ({
          id: c.id,
          capability: c.id,
          title:
            history?.realData && typeof c.display?.operation === 'string'
              ? c.display.operation
              : c.id,
          ...(history?.realData ? { description: c.display?.summary ?? '' } : {}),
          domain: '数据',
          sideEffect: c.sideEffect,
          schema: c.inputSchema!,
          registered: true
        }))
        .filter(
          (c) =>
            !history?.realData ||
            !host.runtime.harness.capabilityCatalog
              .list()
              .some((registered) => registered.id === c.id)
        ),
      {
        id: 'projects.files.read',
        capability: 'projects.files.read',
        title: '读取项目文件',
        domain: '项目与代码',
        sideEffect: 'none' as const,
        schema: { type: 'object', properties: {} },
        registered: true
      }
    ];
    const permissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, store),
      () => catalog
    );
    permissions.attachApplications(declarations);
    const reference = {
      kind: 'native-tool-preparation' as const,
      runId,
      runtimeSessionId,
      writerFence: ownership.writerFence,
      callId: 'tool:ingest',
      generation: run.leaseGeneration,
      bindingDigest: binding.closureDigest
    };
    const args =
        history?.arguments ??
        (dynamic ? { question: 'Read selected source' } : { projectPath: 'reports/input.csv' }),
      leaf = { path: 'reports/input.csv' };
    const offer = (await permissions.offer(run, capability, args))!;
    expect(
      offer,
      JSON.stringify({
        definition: permissions.definition(capability, run),
        context: await permissions.contexts(owner.userId, capability)
      })
    ).toBeTruthy();
    const define = (capability: string) => {
      const definition = permissions.definition(capability, run);
      if (!definition || !('sideEffect' in definition) || !('schema' in definition))
        throw new Error('Registered tool definition missing');
      return definition;
    };
    const grant = async (mode: 'allow' | 'deny') => {
      const policyKey = `application:${projects.installation.itemId}`;
      const setting = (await permissions.snapshot(owner.userId, policyKey)).capabilities.find(
        (c) => c.id === 'projects.files.read'
      )!;
      await permissions.setMode(
        owner.userId,
        {
          capability: 'projects.files.read',
          revision: setting.settingsRevision,
          definitionDigest: setting.definitionDigest
        },
        mode,
        policyKey
      );
    };
    const prepare = () =>
      permissions.declareApplicationCall(reference, run, capability, args, offer);
    const dispatch = async (callId = reference.callId) => {
      const attemptId = newEntityId(),
        definition = define(capability);
      expect(
        await ledger.beginDispatch({
          ownership,
          callId,
          attemptId,
          providerOrTool: capability,
          kind: 'tool',
          intent: {
            executionPin: { capability: capability },
            arguments: args,
            sideEffect: definition.sideEffect,
            schemaDigest:
              'sha256:' +
              createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')
          }
        })
      ).toMatchObject({ state: 'new' });
      return {
        kind: 'executing' as const,
        callId,
        attemptId,
        generation: run.leaseGeneration,
        bindingDigest: binding.closureDigest
      };
    };
    const nextRun = async (
      sections: NonNullable<RunRecord['input']['sessionContext']>['sections']
    ) => {
      if (!session) throw new Error('session fixture required');
      const accepted = await admit(session.sessionId);
      const nextId = newEntityId(),
        nextBudget = { ...budget, maxCalls: 11 };
      const nextBinding = buildExecutionBinding({
        principal,
        agent: null,
        model: null,
        skills: [],
        budget: nextBudget,
        tools: capabilities.map((capability) => ({
          capability,
          capabilityVersion: '1.0.0',
          plugin: null,
          operations: []
        })),
        ...(composition ? { pluginComposition: composition.composition } : {}),
        targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
        compilerVersion: 'execution-binding-compiler/v1'
      });
      await store.submitRun({
        sessionAdmission: {
          sessionId: session.sessionId,
          inputId: accepted.inputId,
          stopEpoch: 0,
          role: 'root'
        },
        sessionContext: {
          sessionId: session.sessionId,
          sourceInputSeq: session.inputSeq,
          answeringInputSeq: accepted.inputSeq,
          policyRevision: 0,
          digest: 'isolated-later-history',
          sections
        },
        runId: nextId,
        taskId: newEntityId(),
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        authority: 'isolated',
        idempotencyKey: nextId,
        idempotencyDigest: nextId,
        prompt: '',
        tools: capabilities,
        budget: nextBudget,
        binding: nextBinding,
        principal,
        history: null,
        executionKind: 'harness',
        approvalMode: 'full_access',
        now: new Date()
      });
      expect(
        (
          await ledger.claimQueuedRun({
            runId: nextId,
            runtimeSessionId: newEntityId(),
            tenantId: owner.tenantId,
            workspaceId: 'personal',
            conversationId: newEntityId(),
            publicationId: 'isolated',
            generationId: 'isolated',
            createdAt: new Date().toISOString()
          })
        ).claimed
      ).toBe(true);
      return (await store.getRun(nextId))!;
    };
    return {
      sessions,
      nextRun,
      capability,
      host,
      rootPermission,
      db,
      apps,
      store,
      ledger,
      ownership,
      owner,
      run,
      reference,
      args,
      leaf,
      offer,
      permissions,
      declarations,
      define,
      grant,
      prepare,
      dispatch,
      data,
      projects,
      catalog,
      close: async () => {
        await host.close();
        await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    };
  } catch (error) {
    await host.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
}

it('authenticates a retained source selector before use and binds it to the original dependency paths', async () => {
  let selections = 0;
  let path = 'reports/input.csv';
  const f = await fixture(true, async () => {
    selections++;
    return {
      dependencies: [{ capability: 'project.files.read', arguments: { path } }],
      sourceDigest: createHash('sha256').update('retained-original-source').digest('hex'),
      withRead: async (task) => task()
    };
  });
  try {
    await f.grant('allow');
    await f.prepare();
    const origin = await f.dispatch();
    await f.ledger.recordReceipt(
      {
        runId: f.run.id,
        callId: origin.callId,
        attemptId: origin.attemptId,
        providerOrTool: f.capability,
        kind: 'tool',
        writerFence: f.ownership.writerFence
      },
      { outcome: 'succeeded', result: { value: { retainedRevision: 1 } } }
    );
    const evidence = (await f.store.readToolEvidence(f.run.id, origin.callId))!;
    const parent = {
      capability: f.capability,
      arguments: f.args,
      origin: { kind: 'recorded' as const, evidence }
    };
    await f.db.query('UPDATE test_dependency_source SET revision=2');
    const read = () =>
      f.permissions.withApplicationCallDependencies(f.run, parent, () =>
        f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
      );
    await expect(read()).resolves.toBeTruthy();
    expect(selections).toBe(1);
    const forged = {
      ...parent,
      origin: {
        kind: 'recorded' as const,
        evidence: { ...evidence, result: { encoding: 'stored-json' as const, content: '{}' } }
      }
    };
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, forged, async () => 'forged')
    ).rejects.toThrow();
    expect(selections).toBe(1);
    path = 'reports/other.csv';
    let consumed = false;
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        consumed = true;
      })
    ).rejects.toThrow();
    expect(consumed).toBe(false);
    path = f.leaf.path;
    await f.grant('deny');
    await expect(read()).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it.each(['executing', 'recorded'] as const)(
  'closes %s retained callback permission and SQL access before asynchronous parent tail checks',
  async (kind) => {
    const selected = async () => ({
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: 'retained-source',
      withRead: async <T>(task: () => Promise<T>) => task()
    });
    const f = await fixture(
      true,
      kind === 'recorded' ? selected : undefined,
      1,
      kind === 'executing' ? selected : undefined
    );
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const query = f.db.query.bind(f.db);
    try {
      await f.grant('allow');
      await f.prepare();
      const origin = await f.dispatch();
      if (kind === 'recorded')
        await f.ledger.recordReceipt(
          {
            runId: f.run.id,
            callId: origin.callId,
            attemptId: origin.attemptId,
            providerOrTool: f.capability,
            kind: 'tool',
            writerFence: f.ownership.writerFence
          },
          { outcome: 'succeeded', result: { value: { retainedRevision: 1 } } }
        );
      const parent = {
        capability: f.capability,
        arguments: f.args,
        origin:
          kind === 'executing'
            ? origin
            : {
                kind: 'recorded' as const,
                evidence: (await f.store.readToolEvidence(f.run.id, origin.callId))!
              }
      };
      let tail = false,
        paused = false;
      let reached!: () => void;
      const atTail = new Promise<void>((resolve) => {
        reached = resolve;
      });
      f.db.query = async (...args) => {
        if (tail && !paused && args[0].includes('SELECT * FROM agent_call_correlations')) {
          paused = true;
          reached();
          await released;
        }
        return query(...args);
      };
      let late!: Promise<{ permission: boolean; sql: boolean }>;
      const success = (task: () => Promise<unknown>) =>
        task().then(
          () => true,
          () => false
        );
      const consuming = f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        late = atTail.then(async () => ({
          permission: await success(() =>
            f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
          ),
          sql: await success(() => f.db.query('SELECT 1'))
        }));
        tail = true;
        return 'original result';
      });
      await atTail;
      const result = await late;
      release();
      expect(await consuming).toBe('original result');
      expect(result).toEqual({ permission: false, sql: false });
    } finally {
      release();
      f.db.query = query;
      await f.close();
    }
  },
  60000
);

it('holds the declared source generation through each actual read and refuses changes without widening the original call', async () => {
  const f = await fixture(true);
  try {
    await f.grant('allow');
    await f.prepare();
    const [declaration] = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
    expect(declaration).toMatchObject({
      capability: 'data.query',
      dependencySourceDigest: createHash('sha256').update('1').digest('hex'),
      dependencies: [{ capability: 'project.files.read' }]
    });
    const parent = { capability: f.capability, arguments: f.args, origin: await f.dispatch() };
    const read = () =>
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf);
    await expect(read()).rejects.toThrow();
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, read)
    ).resolves.toBeTruthy();
    let change!: () => void;
    const changed = new Promise<void>((resolve) => {
      change = resolve;
    }).then(() => f.db.query('UPDATE test_dependency_source SET revision=2'));
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        await read();
        change();
        await changed;
        // An unrelated async mutation must be visible to this original SQL fence.
        await f.db.query('SELECT revision FROM test_dependency_source');
      })
    ).rejects.toMatchObject({ code: 'sqlite_compare_and_swap_failed' });
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, read)
    ).rejects.toThrow();
    await expect(f.prepare()).rejects.toThrow('application_call_declaration_conflict');
    expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual([declaration]);
    await f.db.query('UPDATE test_dependency_source SET revision=1');
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, read)
    ).resolves.toBeTruthy();
    let revoke!: () => void;
    const revoked = new Promise<void>((resolve) => {
      revoke = resolve;
    }).then(() => f.grant('deny'));
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        await read();
        revoke();
        await revoked;
        await read();
      })
    ).rejects.toThrow();
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, read)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it('does not derive a project dependency grant from parent full_access and records nothing before explicit authorization', async () => {
  const f = await fixture();
  try {
    await expect(f.prepare()).rejects.toThrow('application_dependency_permission_required');
    expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual([]);
    const approvals = new SqliteRunToolApprovalPort(f.db);
    const digest = createHash('sha256').update(JSON.stringify(f.args)).digest('hex');
    await approvals.recordPendingApproval({
      runId: f.run.id,
      runtimeSessionId: f.ownership.runtimeSessionId,
      callId: f.reference.callId,
      toolName: 'data.ingest',
      argumentsDigest: digest,
      argumentsJson: JSON.stringify(f.args),
      reason: 'operation-confirmation',
      writerFence: f.ownership.writerFence,
      expiresAt: new Date(Date.now() + 60_000)
    });
    expect(
      await approvals.decideApproval({
        runId: f.run.id,
        callId: f.reference.callId,
        decision: 'approved',
        requestDigest: digest,
        decidedBy: f.owner.userId,
        now: new Date()
      })
    ).toMatchObject({ outcome: 'decided' });
    await expect(f.prepare()).rejects.toThrow('application_dependency_permission_required');
    expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual([]);
  } finally {
    await f.close();
  }
}, 60000);

it('seals an exact dependency into the original parent declaration and rechecks current grants and installation', async () => {
  const f = await fixture();
  try {
    await f.grant('allow');
    await f.prepare();
    await f.prepare();
    const records = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      callId: f.reference.callId,
      capability: 'data.ingest',
      dependencies: [{ capability: 'project.files.read' }]
    });
    expect(
      (await f.db.query('SELECT * FROM agent_call_correlations WHERE run_id=?', [f.run.id])).rows
    ).toHaveLength(0);
    const origin = await f.dispatch();
    const parent = { capability: 'data.ingest', arguments: f.args, origin };
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', {
        path: 'elsewhere.csv'
      })
    ).rejects.toThrow();
    await expect(
      f.permissions.assertApplicationDependency(
        f.run,
        { ...parent, origin: { ...origin, attemptId: newEntityId() } },
        'project.files.read',
        f.leaf
      )
    ).rejects.toThrow();
    const definition = f.catalog.find((d) => d.id === 'project.files.read')!;
    const original = definition.schema;
    definition.schema = {
      type: 'object',
      properties: { path: { type: 'string' }, changed: { type: 'boolean' } }
    };
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
    definition.schema = original;
    await f.grant('deny');
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
    await f.grant('allow');
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    await f.ledger.releaseWriter(f.ownership);
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it('uses the successful original receipt and writer for historical consumption, including after writer takeover', async () => {
  const f = await fixture();
  try {
    await f.grant('allow');
    await f.prepare();
    const origin = await f.dispatch();
    const parent = { capability: 'data.ingest', arguments: f.args, origin };
    await f.ledger.recordReceipt(
      {
        runId: f.run.id,
        callId: origin.callId,
        attemptId: origin.attemptId,
        providerOrTool: 'data.ingest',
        kind: 'tool',
        writerFence: f.ownership.writerFence
      },
      { outcome: 'succeeded', result: { value: { sourceId: newEntityId(), rows: 1 } } }
    );
    const evidence = (await f.store.readToolEvidence(f.run.id, origin.callId))!;
    expect(evidence.callId).toBe(origin.callId);
    const recorded = { ...parent, origin: { kind: 'recorded' as const, evidence } };
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
    await expect(
      f.permissions.assertApplicationDependency(f.run, recorded, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    await expect(
      f.permissions.assertApplicationDependency(
        f.run,
        {
          ...recorded,
          origin: {
            kind: 'recorded',
            evidence: { ...evidence, result: { encoding: 'stored-json', content: '{}' } }
          }
        },
        'project.files.read',
        f.leaf
      )
    ).rejects.toThrow();
    await f.ledger.releaseWriter(f.ownership);
    const resumed = await f.ledger.claimWriter({
      ...f.ownership,
      createdAt: new Date().toISOString()
    });
    expect(resumed.claimed).toBe(true);
    const fresh = (await f.ledger.resolveRunForSession(f.ownership.runtimeSessionId))!;
    expect(fresh.writerFence).not.toBe(f.ownership.writerFence);
    await expect(
      f.permissions.assertApplicationDependency(f.run, recorded, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    await f.grant('deny');
    await expect(
      f.permissions.assertApplicationDependency(f.run, recorded, 'project.files.read', f.leaf)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it('rejects missing legacy dependencies, declaration changes, stale bindings and closed dependent installations', async () => {
  const f = await fixture();
  try {
    await f.grant('allow');
    await f.prepare();
    const [record] = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
    const { dependencies: _, ...legacy } = {
      ...record!,
      id: newEntityId(),
      callId: 'tool:legacy-ingest'
    };
    await f.db.query(
      'INSERT INTO capability_call_declarations(id,owner_id,run_id,call_id,generation,binding_digest,writer_digest,capability,executor_key,record_json) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [
        legacy.id,
        legacy.ownerId,
        legacy.runId,
        legacy.callId,
        legacy.generation,
        legacy.bindingDigest,
        legacy.writerDigest,
        legacy.capability,
        legacy.executorKey,
        JSON.stringify(legacy)
      ]
    );
    await expect(
      f.permissions.declareApplicationCall(
        { ...f.reference, callId: legacy.callId },
        f.run,
        'data.ingest',
        f.args,
        f.offer
      )
    ).rejects.toThrow('application_call_declaration_conflict');
    const legacyOrigin = await f.dispatch(legacy.callId);
    await expect(
      f.permissions.assertApplicationDependency(
        f.run,
        { capability: 'data.ingest', arguments: f.args, origin: legacyOrigin },
        'project.files.read',
        f.leaf
      )
    ).rejects.toThrow();
    await expect(
      f.db.query("UPDATE capability_call_declarations SET record_json='{}' WHERE id=?", [
        record!.id
      ])
    ).rejects.toThrow('application_declaration_immutable');
    await expect(
      f.permissions.declareApplicationCall(
        f.reference,
        f.run,
        'data.ingest',
        { projectPath: 'different.csv' },
        f.offer
      )
    ).rejects.toThrow('application_call_declaration_conflict');
    const origin = await f.dispatch();
    const parent = { capability: 'data.ingest', arguments: f.args, origin };
    for (const altered of [
      { ...origin, generation: origin.generation + 1 },
      { ...origin, bindingDigest: '0'.repeat(64) },
      { ...origin, callId: 'tool:missing' }
    ])
      await expect(
        f.permissions.assertApplicationDependency(
          f.run,
          { ...parent, origin: altered },
          'project.files.read',
          f.leaf
        )
      ).rejects.toThrow();
    await expect(
      f.permissions.assertApplicationDependency(
        f.run,
        { ...parent, arguments: { ...f.args, limit: 1 } },
        'project.files.read',
        f.leaf
      )
    ).rejects.toThrow();
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    const installation = f.projects.installation;
    await f.apps.installations.control(installation.owner, installation.id, {
      action: 'disable',
      expectedRevision: installation.controlRevision,
      idempotencyKey: newEntityId()
    });
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it.each([1001, 2001])(
  'persists %i distinct path declarations sharing one installation without exceeding SQLite statement limits',
  async (count) => {
    const w = await fixture(true, undefined, count);
    try {
      await w.grant('allow');
      const definition = w.define('project.files.read');
      const dependencies = [];
      for (let index = 0; index < count; index++) {
        const args = { path: `reports/input-${index}.csv` };
        const offer = await w.permissions.offer(w.run, definition.id, args);
        if (!offer) throw new Error('dependency offer unavailable');
        dependencies.push({ definition, arguments: args, offer });
      }
      const result = await w.declarations.declare(
        w.reference,
        w.run,
        w.define(w.capability),
        w.args,
        w.offer,
        dependencies
      );
      const stored = (
        await w.db.query('SELECT record_json FROM capability_call_declarations WHERE id=?', [
          result.id
        ])
      ).rows[0]!;
      const record = JSON.parse(String(stored.record_json));
      expect(record.dependencies).toHaveLength(count);
      expect(
        new Set(record.dependencies.map((row: { argumentsDigest: string }) => row.argumentsDigest))
          .size
      ).toBe(count);
      expect(
        record.dependencies.every(
          (row: { scope: { installationId: string } }) =>
            row.scope.installationId === w.projects.installation.id
        )
      ).toBe(true);
    } finally {
      await w.close();
    }
  },
  180000
);

it('authenticates the original in-flight writer before selecting retained execution sources', async () => {
  let selections = 0;
  let path = 'reports/input.csv';
  let selectedOrigin: unknown;
  const f = await fixture(true, undefined, 1, async (_run, _cap, _args, origin) => {
    selections++;
    selectedOrigin = origin;
    return {
      dependencies: [{ capability: 'project.files.read', arguments: { path } }],
      sourceDigest: createHash('sha256').update('owner-retained-executing-source').digest('hex'),
      withRead: (task) =>
        f.db.withReadConsumerGuard(() =>
          f.db.withCommitGuard(
            [
              {
                sql: 'SELECT 1 FROM test_dependency_source WHERE revision=2',
                expectRows: 1,
                beforeCommit: true
              }
            ],
            task
          )
        )
    };
  });
  try {
    await f.grant('allow');
    await f.prepare();
    const origin = await f.dispatch();
    const parent = { capability: f.capability, arguments: f.args, origin };
    await f.db.query('UPDATE test_dependency_source SET revision=2');
    for (const forged of [
      { ...parent, origin: { ...origin, callId: 'tool:other' } },
      { ...parent, origin: { ...origin, attemptId: newEntityId() } },
      { ...parent, origin: { ...origin, generation: origin.generation + 1 } },
      { ...parent, arguments: { question: 'different arguments' } }
    ])
      await expect(
        f.permissions.withApplicationCallDependencies(f.run, forged, async () => 'forged')
      ).rejects.toThrow();
    expect(selections).toBe(0);
    const read = () =>
      f.permissions.withApplicationCallDependencies(f.run, parent, () =>
        f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
      );
    await expect(read()).resolves.toBeTruthy();
    expect(selectedOrigin).toEqual(origin);
    expect(selections).toBe(1);
    path = 'reports/other.csv';
    let disclosed = false;
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        disclosed = true;
      })
    ).rejects.toThrow();
    expect(disclosed).toBe(false);
    path = f.leaf.path;
    await f.db.query('UPDATE test_dependency_source SET revision=3');
    await expect(read()).rejects.toThrow();
    await f.db.query('UPDATE test_dependency_source SET revision=2');
    await f.grant('deny');
    await expect(read()).rejects.toThrow();
    await f.grant('allow');
    await expect(read()).resolves.toBeTruthy();
    await expect(
      f.permissions.withApplicationCallDependencies(f.run, parent, async () => {
        await f.ledger.recordReceipt(
          {
            runId: f.run.id,
            callId: origin.callId,
            attemptId: origin.attemptId,
            providerOrTool: f.capability,
            kind: 'tool',
            writerFence: f.ownership.writerFence
          },
          { outcome: 'succeeded', result: { value: { original: true } } }
        );
        return 'stale executing result';
      })
    ).rejects.toThrow('application_dependency_declaration_required');
    expect(await f.store.readToolEvidence(f.run.id, origin.callId)).not.toBeNull();
    const before = selections;
    await expect(read()).rejects.toThrow();
    expect(selections).toBe(before);
  } finally {
    await f.close();
  }
});

async function historicalFixture(
  resolve?: ApplicationDependencyResolver['historical'],
  declare = true,
  mode:
    | 'dynamic'
    | 'static-file'
    | 'static-metadata'
    | 'legacy-dynamic'
    | 'missing-static'
    | 'root-metadata'
    | 'root-content' = 'dynamic',
  copyPart?: 'result' | 'arguments',
  automaticSummary: boolean | 'twice' = false,
  maintenance?: ApplicationDependencyResolver['maintenance']
) {
  const dynamic = mode === 'dynamic';
  const capability =
    mode === 'root-content'
      ? 'data.addText'
      : mode === 'root-metadata'
        ? 'data.collection.list'
        : mode === 'static-metadata'
          ? 'data.methods.search'
          : mode === 'dynamic' || mode === 'legacy-dynamic'
            ? 'data.query'
            : 'data.ingest';
  const args =
    capability === 'data.addText'
      ? { name: 'Original history', text: 'Original historical attachment bytes. '.repeat(8) }
      : capability === 'data.collection.list'
        ? {}
        : capability === 'data.methods.search'
          ? { query: '', offset: 0, limit: 20 }
          : capability === 'data.query'
            ? { question: 'Read selected source' }
            : { projectPath: 'reports/input.csv' };
  const f = await fixture(dynamic, undefined, 1, undefined, {
    resolve,
    maintenance,
    capability,
    arguments: args,
    realData: mode === 'root-metadata' || mode === 'root-content'
  });
  try {
    await f.grant('allow');
    if (mode === 'root-metadata' || mode === 'root-content') {
      await f.rootPermission('data', [capability], true);
      if (mode === 'root-content') {
        await f.rootPermission('files', ['files.import', 'files.read', 'files.list'], true);
        await f.rootPermission('documents', ['documents.read'], true);
      }
    }
    if (declare) await f.prepare();
    let callId = f.reference.callId;
    if (mode === 'missing-static') {
      const [original] = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
      const { dependencies: _dependencies, ...legacy } = {
        ...original!,
        id: newEntityId(),
        callId: 'tool:legacy-static'
      };
      await f.db.query(
        'INSERT INTO capability_call_declarations(id,owner_id,run_id,call_id,generation,binding_digest,writer_digest,capability,executor_key,record_json) VALUES(?,?,?,?,?,?,?,?,?,?)',
        [
          legacy.id,
          legacy.ownerId,
          legacy.runId,
          legacy.callId,
          legacy.generation,
          legacy.bindingDigest,
          legacy.writerDigest,
          legacy.capability,
          legacy.executorKey,
          JSON.stringify(legacy)
        ]
      );
      callId = legacy.callId;
    }
    const origin = await f.dispatch(callId);
    let value: Record<string, unknown> = { originalRevision: 1 };
    if (mode === 'root-metadata' || mode === 'root-content') {
      const result = await f.host.runtime.context.dataApplicationHost.service.target.execute({
        callId: origin.callId,
        attemptId: origin.attemptId,
        leaseGeneration: f.run.leaseGeneration,
        capabilityId: capability,
        capabilityVersion: '1.0.0',
        idempotencyKey: origin.callId,
        deadlineMs: 30000,
        input: {
          ...args,
          invocation: {
            runId: f.run.id,
            bindingDigest: f.run.binding!.closureDigest,
            generation: f.run.leaseGeneration
          }
        },
        authorization: {
          tenantId: f.owner.tenantId,
          workspaceId: 'personal',
          subject: `user:${f.owner.userId}`,
          grants: []
        },
        target: { id: 'keeco-data-chat', kind: 'local-trusted' }
      });
      expect(result, JSON.stringify(result)).toMatchObject({ outcome: 'succeeded' });
      if (result.outcome !== 'succeeded') throw new Error('actual Data execution failed');
      value = result.output as Record<string, unknown>;
      expect(value.dataSourceEvidence).toMatchObject({
        coverage: mode === 'root-metadata' ? 'metadata-only' : 'sources',
        invocation: { operationId: f.run.id }
      });
    }
    await f.ledger.recordReceipt(
      {
        runId: f.run.id,
        callId: origin.callId,
        attemptId: origin.attemptId,
        providerOrTool: f.capability,
        kind: 'tool',
        writerFence: f.ownership.writerFence
      },
      {
        outcome: 'succeeded',
        result: { isError: false, value, content: [{ type: 'text', text: JSON.stringify(value) }] }
      }
    );
    let copyCallId: string | undefined;
    let copyValue: Record<string, unknown> | undefined;
    if (copyPart) {
      const readback = agentRuntimeTools({
        store: {
          listCalls: (runId) => f.store.listCalls(runId),
          readToolEvidence: (runId, callId) => f.store.readToolEvidence(runId, callId)
        },
        catalog: { describeCapability: () => null }
      }).find((tool) => tool.id === 'agent.result')!;
      const parameters = readback.schema.parse({
        callId: origin.callId,
        part: copyPart,
        offset: 1,
        maxCharacters: 30
      });
      copyValue = (await readback.run(parameters, f.run)) as Record<string, unknown>;
      copyCallId = 'tool:readback';
      const attemptId = newEntityId();
      expect(
        await f.ledger.beginDispatch({
          ownership: f.ownership,
          callId: copyCallId,
          attemptId,
          providerOrTool: 'agent.result',
          kind: 'tool',
          intent: {
            executionPin: { capability: 'agent.result' },
            schemaDigest:
              'sha256:' +
              createHash('sha256')
                .update(JSON.stringify(z.toJSONSchema(readback.schema)))
                .digest('hex'),
            arguments: parameters,
            sideEffect: 'none'
          }
        })
      ).toMatchObject({ state: 'new' });
      await f.ledger.recordReceipt(
        {
          runId: f.run.id,
          callId: copyCallId,
          attemptId,
          providerOrTool: 'agent.result',
          kind: 'tool',
          writerFence: f.ownership.writerFence
        },
        {
          outcome: 'succeeded',
          result: {
            isError: false,
            value: copyValue,
            content: [{ type: 'text', text: JSON.stringify(copyValue) }]
          }
        }
      );
    }
    expect(
      (
        await f.ledger.settleBridgedRun(f.run.id, {
          output: 'original completed',
          writerFence: f.ownership.writerFence
        })
      ).settled
    ).toBe(true);
    const evidence = (await f.store.readToolEvidence(f.run.id, origin.callId))!;
    const sessionId = f.run.input.sessionContext!.sessionId;
    const messages = new SessionModelMessages(
      new SqliteSessionMessageEvidenceSource(f.db, f.store),
      f.ledger,
      f.sessions.store
    );
    const trace = await messages.getCall(f.run.tenantId, sessionId, f.run.id, origin.callId);
    expect(trace).toBeTruthy();
    const reference = `native-call:${f.run.id}:${origin.callId}`;
    await f.sessions.store.foldItemEvent({ tenantId: f.run.tenantId }, sessionId, {
      itemId: reference,
      kind: 'call',
      parentItemId: null,
      audience: 'members',
      throughSeq: 1,
      payload: {
        kind: 'tool',
        runId: f.run.id,
        callId: origin.callId,
        tool: f.capability,
        sourceInputSeq: 1
      },
      now: new Date()
    });
    const section = {
      role: 'notice' as const,
      inputId: null,
      text: JSON.stringify({ traceReference: reference, trace, truncated: false })
    };
    const source = sessionToolEvidence([section])[0]!;
    let historySection = section;
    if (copyCallId) {
      const copyReference = `native-call:${f.run.id}:${copyCallId}`;
      await f.sessions.store.foldItemEvent({ tenantId: f.run.tenantId }, sessionId, {
        itemId: copyReference,
        kind: 'call',
        parentItemId: null,
        audience: 'members',
        throughSeq: 2,
        payload: {
          kind: 'tool',
          runId: f.run.id,
          callId: copyCallId,
          tool: 'agent.result',
          sourceInputSeq: 1
        },
        now: new Date()
      });
      const copyTrace = await messages.getCall(f.run.tenantId, sessionId, f.run.id, copyCallId);
      expect(copyTrace).toBeTruthy();
      historySection = {
        ...section,
        text: JSON.stringify({ traceReference: copyReference, trace: copyTrace, truncated: false })
      };
    }
    let sections = [historySection] as NonNullable<
      RunRecord['input']['sessionContext']
    >['sections'];
    if (automaticSummary) {
      const context = new SessionContextService({
        store: f.sessions.store,
        admission: f.sessions.admission,
        runs: {
          getRun: async (tenantId, runId) => {
            const run = await f.store.getRun(runId);
            return run?.tenantId === tenantId ? { runId, output: run.output } : null;
          },
          createContextReader: (tenantId, id) => messages.createContextReader(tenantId, id),
          getMessage: (tenantId, id, runId, callId) =>
            messages.getMessage(tenantId, id, runId, callId),
          getCall: (tenantId, id, runId, callId) => messages.getCall(tenantId, id, runId, callId)
        }
      });
      const scope = { tenantId: f.run.tenantId };
      await f.sessions.store.appendEvents(scope, sessionId, [
        {
          eventId: `receipt:${f.run.id}:${origin.callId}`,
          type: 'call.updated',
          audience: 'members',
          source: { kind: 'run', id: f.run.id, eventId: origin.callId },
          actor: { type: 'agent', id: 'builtin:assistant' },
          itemId: reference,
          payload: {
            kind: 'tool',
            runId: f.run.id,
            callId: origin.callId,
            tool: f.capability,
            sourceInputSeq: 1
          },
          occurredAt: new Date()
        }
      ]);
      if (copyCallId)
        await f.sessions.store.appendEvents(scope, sessionId, [
          {
            eventId: `receipt:${f.run.id}:${copyCallId}`,
            type: 'call.updated',
            audience: 'members',
            source: { kind: 'run', id: f.run.id, eventId: copyCallId },
            actor: { type: 'agent', id: 'builtin:assistant' },
            itemId: `native-call:${f.run.id}:${copyCallId}`,
            payload: {
              kind: 'tool',
              runId: f.run.id,
              callId: copyCallId,
              tool: 'agent.result',
              sourceInputSeq: 1
            },
            occurredAt: new Date()
          }
        ]);
      const session = (await f.sessions.store.getSession(scope, sessionId))!;
      const beforeInputSeq = session.nextInputSeq;
      const snapshot = await context.buildSnapshot(scope, sessionId, {
        position: { audience: 'members', historyFromInputSeq: 1 },
        beforeInputSeq
      });
      expect(snapshot.sections.some((entry) => entry.text.includes('data.addText'))).toBe(true);
      if (copyCallId)
        expect(
          sessionToolEvidence(snapshot.sections).some((entry) => entry.callId === copyCallId)
        ).toBe(true);
      // Test only the accepted-summary persistence/auth boundary. No model adapter or model invocation.
      await context.compactAutomatically(scope, sessionId, {
        throughSeq: await f.sessions.store.eventHead(scope, sessionId),
        summaryText: 'Historical Data summary: Original historical attachment bytes.',
        actor: { type: 'human', id: f.owner.userId },
        now: new Date(),
        sourceDigest: snapshot.digest,
        beforeInputSeq,
        modelId: newEntityId()
      });
      if (automaticSummary === 'twice') {
        const again = await context.buildSnapshot(scope, sessionId, {
          position: { audience: 'members', historyFromInputSeq: 1 },
          beforeInputSeq
        });
        expect(sessionToolEvidence(again.sections)).toHaveLength(0);
        await context.compactAutomatically(scope, sessionId, {
          throughSeq: await f.sessions.store.eventHead(scope, sessionId),
          summaryText: 'Historical Data summary: Original historical attachment bytes.',
          actor: { type: 'human', id: f.owner.userId },
          now: new Date(),
          sourceDigest: again.digest,
          beforeInputSeq,
          modelId: newEntityId()
        });
      }
      const compacted = await context.buildSnapshot(scope, sessionId);
      expect(compacted.sections.some((entry) => entry.role === 'summary')).toBe(true);
      sections = compacted.sections.map(({ role, inputId, text, summarySource }) => ({
        role,
        inputId,
        text,
        ...(summarySource ? { summarySource } : {})
      }));
      expect(
        sessionToolEvidence(sections),
        JSON.stringify({
          statistics: compacted.accounting,
          sections: compacted.sections.map((entry) => ({
            role: entry.role,
            seq: entry.seq,
            source: entry.sourceItemId
          }))
        })
      ).toHaveLength(0);
    }
    const accessRun = await f.nextRun(sections);
    expect(accessRun.binding!.closureDigest).not.toBe(f.run.binding!.closureDigest);
    const parent = (
      entry: typeof source,
      sourceScope: NonNullable<Parameters<SessionEvidenceOptions['authorizeSources']>[4]>
    ): ApplicationDependencyParent => ({
      capability: f.capability,
      arguments: f.args,
      origin: { kind: 'historical', evidence, source: entry, sourceScope }
    });
    const readerFor = (authorizeSources: SessionEvidenceOptions['authorizeSources']) =>
      new SessionEvidenceReader({ store: f.sessions.store, messages, authorizeSources });
    return {
      ...f,
      source,
      accessRun,
      evidence,
      messages,
      readerFor,
      parent,
      copyCallId,
      copyValue
    };
  } catch (error) {
    await f.close();
    throw error;
  }
}

it('consumes the original declaration from a completed Run through current Session history and permissions', async () => {
  const selected: { access: string; source: string; sourceStatus: string }[] = [];
  const f = await historicalFixture(async (accessRun, sourceRun) => {
    selected.push({ access: accessRun.id, source: sourceRun.id, sourceStatus: sourceRun.status });
    return {
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: createHash('sha256').update('original historical source').digest('hex'),
      withRead: async (task) => task()
    };
  });
  try {
    let consumed = 0;
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      const parent = f.parent(entries[0]!, scope!);
      await f.permissions.withApplicationCallDependencies(f.accessRun, parent, async () => {
        await f.permissions.assertApplicationDependency(
          f.accessRun,
          parent,
          'project.files.read',
          f.leaf
        );
        consumed++;
      });
      return [true];
    });
    await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).resolves.toEqual(
      f.source
    );
    expect(consumed).toBe(1);
    expect(selected).toEqual([
      { access: f.accessRun.id, source: f.run.id, sourceStatus: 'succeeded' }
    ]);
    expect(
      (await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).map(
        (record) => record.runId
      )
    ).toEqual([f.run.id]);
    await f.grant('deny');
    await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow();
    expect(consumed).toBe(1);
  } finally {
    await f.close();
  }
}, 60000);

it('fences historical source selection SQL when its original Session reader callback has ended', async () => {
  let release!: () => void, entered!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const f = await historicalFixture(async () => {
    entered();
    await wait;
    await f.db.query("INSERT INTO test_historical_effects VALUES('escaped')");
    return {
      dependencies: [{ capability: 'project.files.read', arguments: f.leaf }],
      sourceDigest: 'original source',
      withRead: async (task) => task()
    };
  });
  let child: Promise<unknown> | undefined;
  try {
    await f.db.query('CREATE TABLE test_historical_effects(value TEXT)');
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      child = f.permissions
        .withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => 'consumed'
        )
        .then(
          () => 'unexpected success',
          (error: unknown) => error
        );
      await ready;
      return [true];
    });
    await reader.read(f.accessRun, f.source.reference, f.source.digest);
    release();
    expect(await child).toBeInstanceOf(Error);
    expect((await f.db.query('SELECT * FROM test_historical_effects')).rows).toEqual([]);
  } finally {
    release();
    await child;
    await f.close();
  }
}, 60000);

it.each([
  'scope',
  'receipt',
  'source',
  'arguments',
  'source-binding',
  'source-session',
  'source-owner',
  'current-status'
] as const)(
  'rejects historical %s substitution before selecting any original resource',
  async (change) => {
    let selections = 0,
      consumed = false,
      applied = false;
    const f = await historicalFixture(async () => {
      selections++;
      return {
        dependencies: [
          { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
        ],
        sourceDigest: 'original historical source',
        withRead: async (task) => task()
      };
    });
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        const parent = f.parent(entries[0]!, scope!);
        if (parent.origin.kind !== 'historical') throw new Error('historical parent required');
        if (change === 'scope') parent.origin.sourceScope = { ...scope! };
        if (change === 'receipt')
          parent.origin.evidence = {
            ...f.evidence,
            result: { content: '{}', encoding: 'stored-json' }
          };
        if (change === 'source') parent.origin.source = { ...entries[0]!, runId: f.accessRun.id };
        if (change === 'arguments') parent.arguments = { question: 'Read another source' };
        if (change === 'source-binding') {
          const binding = buildExecutionBinding({
            ...f.run.binding!,
            budget: { ...f.run.binding!.budget, maxCalls: 12 }
          });
          await f.db.query('UPDATE agent_runs SET binding=? WHERE id=?', [
            JSON.stringify(binding),
            f.run.id
          ]);
        }
        if (change === 'source-session') {
          const other = await f.sessions.store.createSession({
            sessionId: newEntityId(),
            tenantId: f.owner.tenantId,
            workspaceId: 'personal',
            ownerType: 'human',
            ownerId: f.owner.userId,
            title: 'isolated other history',
            now: new Date()
          });
          await f.db.query('UPDATE agent_runs SET session_id=? WHERE id=?', [other.id, f.run.id]);
        }
        if (change === 'source-owner')
          await f.db.query(
            "UPDATE agent_runs SET input=json_set(input,'$.principal.subject.id',?) WHERE id=?",
            [f.accessRun.id, f.run.id]
          );
        if (change === 'current-status')
          await f.db.query("UPDATE agent_runs SET status='canceled' WHERE id=?", [f.accessRun.id]);
        applied = true;
        await f.permissions.withApplicationCallDependencies(f.accessRun, parent, async () => {
          consumed = true;
        });
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow();
      expect(applied).toBe(true);
      expect(selections).toBe(0);
      expect(consumed).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['missing', 'null', 'broader'] as const)(
  'refuses a %s historical selector without substituting the live selection',
  async (mode) => {
    let selections = 0,
      consumed = false;
    const f = await historicalFixture(
      mode === 'missing'
        ? undefined
        : async () => {
            selections++;
            return mode === 'null'
              ? null
              : {
                  dependencies: [
                    {
                      capability: 'project.files.read',
                      arguments: { path: 'reports/not-declared.csv' }
                    }
                  ],
                  sourceDigest: 'historical source',
                  withRead: async (task) => task()
                };
          }
    );
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            consumed = true;
          }
        );
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
        mode === 'broader'
          ? 'application_dependency_declaration_required'
          : 'application_historical_source_unavailable'
      );
      expect(selections).toBe(mode === 'missing' ? 0 : 1);
      expect(consumed).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it('refuses reuse of a historical scope after its original reader returns', async () => {
  let selections = 0,
    saved: ApplicationDependencyParent | undefined;
  const f = await historicalFixture(async () => {
    selections++;
    return {
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: 'historical source',
      withRead: async (task) => task()
    };
  });
  try {
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      saved = f.parent(entries[0]!, scope!);
      await f.permissions.withApplicationCallDependencies(
        f.accessRun,
        saved,
        async () => 'original'
      );
      return [true];
    });
    await reader.read(f.accessRun, f.source.reference, f.source.digest);
    expect(selections).toBe(1);
    await expect(
      f.permissions.withApplicationCallDependencies(f.accessRun, saved!, async () => 'escaped')
    ).rejects.toThrow('session_evidence_source_scope_required');
    expect(selections).toBe(1);
  } finally {
    await f.close();
  }
}, 60000);

it('does not treat a successful historical receipt as a missing original declaration', async () => {
  let selections = 0;
  const f = await historicalFixture(async () => {
    selections++;
    return null;
  }, false);
  try {
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      await f.permissions.withApplicationCallDependencies(
        f.accessRun,
        f.parent(entries[0]!, scope!),
        async () => 'unapproved'
      );
      return [true];
    });
    await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
      'application_dependency_declaration_required'
    );
    expect(selections).toBe(0);
    expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual([]);
  } finally {
    await f.close();
  }
}, 60000);

it.each(['permission', 'run'] as const)(
  'refuses current %s revocation while the historical selector awaits',
  async (change) => {
    let release!: () => void, entered!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let consumed = false;
    const f = await historicalFixture(async () => {
      entered();
      await wait;
      return {
        dependencies: [
          { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
        ],
        sourceDigest: 'original historical source',
        withRead: async (task) => task()
      };
    });
    let pending: Promise<unknown> | undefined;
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            consumed = true;
          }
        );
        return [true];
      });
      pending = reader.read(f.accessRun, f.source.reference, f.source.digest).then(
        () => 'unexpected success',
        (error: unknown) => error
      );
      await ready;
      if (change === 'permission') await f.grant('deny');
      else await f.store.cancelRun(f.accessRun.id, new Date());
      release();
      expect(await pending).toBeInstanceOf(Error);
      expect(consumed).toBe(false);
    } finally {
      release();
      await pending;
      await f.close();
    }
  },
  60000
);

it.each(['binding', 'receipt'] as const)(
  'rechecks original %s after historical resource consumption',
  async (change) => {
    const f = await historicalFixture(async () => ({
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: 'original historical source',
      withRead: async (task) => task()
    }));
    let changed = false;
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            if (change === 'binding') {
              const binding = buildExecutionBinding({
                ...f.run.binding!,
                budget: { ...f.run.binding!.budget, maxCalls: 12 }
              });
              await f.db.query('UPDATE agent_runs SET binding=? WHERE id=?', [
                JSON.stringify(binding),
                f.run.id
              ]);
            } else
              await f.db.query(
                "UPDATE agent_call_correlations SET receipt=json_set(receipt,'$.result.value.originalRevision',2) WHERE run_id=? AND call_id=?",
                [f.run.id, f.evidence.callId]
              );
            changed = true;
            return 'must not disclose';
          }
        );
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
        'application_dependency_declaration_required'
      );
      expect(changed).toBe(true);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['none', 'origin', 'capability', 'arguments'] as const)(
  'rechecks current dependency permission before disclosing a consumed historical result, parent changed=%s',
  async (changeParent) => {
    const f = await historicalFixture(async () => ({
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: 'original historical source',
      withRead: async (task) => task()
    }));
    let consumed = false;
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        const parent = f.parent(entries[0]!, scope!);
        await f.permissions.withApplicationCallDependencies(f.accessRun, parent, async () => {
          consumed = true;
          await f.grant('deny');
          if (changeParent === 'origin') parent.origin = { kind: 'recorded', evidence: f.evidence };
          if (changeParent === 'capability') parent.capability = 'data.sources';
          if (changeParent === 'arguments') parent.arguments = {};
          return 'must not disclose';
        });
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
        'application_dependency_permission_required'
      );
      expect(consumed).toBe(true);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['static-file', 'static-metadata'] as const)(
  'authenticates the original complete %s declaration without inventing a dynamic source digest',
  async (mode) => {
    let consumed = false;
    const f = await historicalFixture(
      async () => ({
        declarationBasis: 'static' as const,
        dependencies:
          mode === 'static-file'
            ? [{ capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }]
            : [],
        sourceDigest: createHash('sha256').update(mode).digest('hex'),
        withRead: async (task) => task()
      }),
      true,
      mode
    );
    try {
      const [original] = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
      expect(original?.dependencySourceDigest).toBeUndefined();
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            consumed = true;
          }
        );
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).resolves.toEqual(
        f.source
      );
      expect(consumed).toBe(true);
      expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual([original]);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['legacy-dynamic', 'missing-static', 'dynamic'] as const)(
  'does not reinterpret %s declarations as a complete static proof',
  async (mode) => {
    let consumed = false;
    const f = await historicalFixture(
      async () => ({
        ...(mode !== 'legacy-dynamic' ? { declarationBasis: 'static' as const } : {}),
        dependencies:
          mode === 'missing-static'
            ? [{ capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }]
            : [],
        sourceDigest: 'retained source',
        withRead: async (task) => task()
      }),
      true,
      mode
    );
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            consumed = true;
          }
        );
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
        'application_dependency_declaration_required'
      );
      expect(consumed).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['omit', 'replace', 'extend'] as const)(
  'refuses a static historical selector that tries to %s the original path',
  async (change) => {
    const f = await historicalFixture(
      async () => ({
        declarationBasis: 'static' as const,
        dependencies:
          change === 'omit'
            ? []
            : [
                {
                  capability: 'project.files.read',
                  arguments: {
                    path: change === 'replace' ? 'reports/other.csv' : 'reports/input.csv'
                  }
                },
                ...(change === 'extend'
                  ? [{ capability: 'project.files.read', arguments: { path: 'reports/other.csv' } }]
                  : [])
              ],
        sourceDigest: 'retained source',
        withRead: async (task) => task()
      }),
      true,
      'static-file'
    );
    let consumed = false;
    try {
      const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
        await f.permissions.withApplicationCallDependencies(
          f.accessRun,
          f.parent(entries[0]!, scope!),
          async () => {
            consumed = true;
          }
        );
        return [true];
      });
      await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow(
        'application_dependency_declaration_required'
      );
      expect(consumed).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it('passes only the authenticated original declaration source shape to the historical selector', async () => {
  let selected: unknown;
  const f = await historicalFixture(async (...args) => {
    selected = (args as unknown[])[6];
    return {
      dependencies: [
        { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
      ],
      sourceDigest: 'retained source',
      withRead: async (task) => task()
    };
  });
  try {
    const [original] = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      await f.permissions.withApplicationCallDependencies(
        f.accessRun,
        f.parent(entries[0]!, scope!),
        async () => {}
      );
      return [true];
    });
    await reader.read(f.accessRun, f.source.reference, f.source.digest);
    expect(selected).toEqual({ dependencySourceDigest: original!.dependencySourceDigest });
    expect(Object.isFrozen(selected)).toBe(true);
  } finally {
    await f.close();
  }
}, 60000);

it('the production native history root refuses Data without original source proof before text assembly', async () => {
  const f = await historicalFixture();
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    await expect(
      history.assemble({
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      })
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it.each([
  [false, 'root-metadata'],
  [true, 'root-metadata'],
  [true, 'root-content']
] as const)(
  'the production history root retains original Data receipts after preparation (reprepared=%s, mode=%s)',
  async (reprepared, mode) => {
    const f = await historicalFixture(undefined, true, mode);
    try {
      const declarations = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
      if (reprepared) {
        const principal = { kind: 'local-owner' as const, id: f.owner.ownerId };
        const initial = (await f.apps.applications.admitted(principal, 'keeco.data'))!;
        await f.apps.applications.controlInstallation(principal, initial.installation.id, {
          action: 'enable',
          expectedRevision: initial.installation.controlRevision
        });
        expect((await f.apps.applications.admitted(principal, 'keeco.data'))!.revision.id).not.toBe(
          initial.revision.id
        );
      }
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const projected = await history.assemble({
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      });
      expect(projected.text).toContain(f.capability);
      await projected.validate();
      expect((await f.store.getRun(f.run.id))!.status).toBe('succeeded');
      expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual(declarations);
      if (reprepared) {
        const scope = applicationPermissionScope(
          f.apps.applications,
          'keeco.data',
          '本机资料与数据'
        );
        const original = declarations.find((row) => row.capability === f.capability)!.scope;
        expect(await scope.current(f.owner.ownerId, f.capability, original)).toEqual(original);
        expect(await scope.current(f.owner.ownerId, f.capability, original, true)).toBeNull();
        for (const change of [
          { ownerId: newEntityId() },
          { installationId: newEntityId() },
          { revisionId: newEntityId() },
          { versionId: newEntityId() },
          { controlRevision: original.controlRevision + 1 },
          { destination: 'another resource' }
        ])
          expect(
            await scope.current(f.owner.ownerId, f.capability, { ...original, ...change })
          ).toBeNull();
        // Resuming history does not renew a revoked grant, even after a restart.
        await f.rootPermission('data', [f.capability], false);
        await expect(projected.validate()).rejects.toThrow();
        await f.rootPermission('data', [f.capability], true);
        await projected.validate();
      }
    } finally {
      await f.close();
    }
  },
  60000
);

it('the production history root rechecks current Data permission on dispatch and permits restoration', async () => {
  const f = await historicalFixture(undefined, true, 'root-metadata');
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    const input = { runId: f.accessRun.id, snapshot: f.accessRun.input.sessionContext!, tools: [] };
    const projected = await history.assemble(input);
    await f.rootPermission('data', [f.capability], false);
    await expect(projected.validate()).rejects.toThrow();
    await expect(history.assemble(input)).rejects.toThrow();
    await f.rootPermission('data', [f.capability], true);
    await projected.validate();
    expect((await history.assemble(input)).text).toBe(projected.text);
  } finally {
    await f.close();
  }
}, 60000);

it('the production history root consumes actual attachment bytes and rejects revoked original file access', async () => {
  const f = await historicalFixture(undefined, true, 'root-content');
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    const input = { runId: f.accessRun.id, snapshot: f.accessRun.input.sessionContext!, tools: [] };
    const projected = await history.assemble(input);
    expect(projected.text).toContain('data.addText');
    const value = JSON.parse(f.evidence.result.content);
    expect(value.dataSourceEvidence.sources.length).toBeGreaterThan(0);
    expect(value.dataSourceEvidence.sources[0].source.resource.owner).toBe('artifact');
    await f.rootPermission('files', ['files.read'], false);
    await expect(projected.validate()).rejects.toThrow();
    await f.rootPermission('files', ['files.read'], true);
    await projected.validate();
    expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
  } finally {
    await f.close();
  }
}, 60000);

it.each(['result', 'arguments'] as const)(
  'the production history root traces an actual %s page to its original Data attachment after the direct notice is omitted',
  async (part) => {
    const f = await historicalFixture(undefined, true, 'root-content', part);
    try {
      expect(f.accessRun.input.sessionContext!.sections).toHaveLength(1);
      expect(sessionToolEvidence(f.accessRun.input.sessionContext!.sections)[0]!.tool).toBe(
        'agent.result'
      );
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const input = {
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      };
      const projected = await history.assemble(input);
      expect(projected.text).toContain('agent.result');
      expect(f.copyValue).toMatchObject({ part, offset: 1, totalCharacters: expect.any(Number) });
      await f.rootPermission('files', ['files.read'], false);
      await expect(projected.validate()).rejects.toThrow();
      await expect(history.assemble(input)).rejects.toThrow();
      await f.rootPermission('files', ['files.read'], true);
      await projected.validate();
      expect((await history.assemble(input)).text).toBe(projected.text);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each([true, 'twice'] as const)(
  'the production history root refuses an automatic Data summary (%s) after its original file permission is revoked',
  async (automaticSummary) => {
    const f = await historicalFixture(undefined, true, 'root-content', undefined, automaticSummary);
    try {
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const input = {
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      };
      const projected = await history.assemble(input);
      expect(projected.text).toContain('Historical Data summary');
      await f.rootPermission('files', ['files.read'], false);
      await expect(projected.validate()).rejects.toThrow();
      await expect(history.assemble(input)).rejects.toThrow();
      await f.rootPermission('files', ['files.read'], true);
      await projected.validate();
      expect((await history.assemble(input)).text).toBe(projected.text);
      expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
    } finally {
      await f.close();
    }
  },
  60000
);

it('maintenance refuses missing original declaration authority without borrowing the completed Run', async () => {
  const f = await historicalFixture(undefined, true, 'static-file');
  let consumed = false;
  try {
    await f.rootPermission('data', [f.capability], true);
    const request = {
      purpose: 'session-compaction' as const,
      principal: f.run.input.principal!,
      sessionId: f.run.input.sessionContext!.sessionId,
      audience: 'members' as const,
      snapshotDigest: 'original',
      sections: f.accessRun.input.sessionContext!.sections
    };
    const reader = new SessionEvidenceReader({
      store: f.sessions.store,
      messages: f.messages,
      authorizeSources: async () => [],
      authorizeMaintenanceSources: async (current, entries, _signal, sourceScope) => {
        await f.permissions.withApplicationMaintenanceDependencies(
          current,
          {
            capability: f.capability,
            arguments: f.args,
            evidence: f.evidence,
            source: entries[0]!,
            sourceScope: sourceScope!
          },
          async () => {
            consumed = true;
          }
        );
        return [true];
      }
    });
    await expect(reader.validateMaintenance(request)).rejects.toThrow(
      'application_maintenance_declaration_required'
    );
    expect(consumed).toBe(false);
    expect((await f.store.getRun(f.run.id))!.status).toBe('succeeded');
  } finally {
    await f.close();
  }
}, 60000);

it.each([false, true])(
  'maintenance consumes an original static declaration with current explicit grants and no access Run (reprepared=%s)',
  async (reprepared) => {
    let selected = 0,
      consumed = 0;
    const f = await historicalFixture(
      undefined,
      true,
      'static-file',
      undefined,
      false,
      async (request, sourceRun) => {
        expect(request.purpose).toBe('session-compaction');
        expect(sourceRun.status).toBe('succeeded');
        selected++;
        return {
          declarationBasis: 'static',
          dependencies: [
            { capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }
          ],
          sourceDigest: 'original-static',
          withRead: async (task) => task()
        };
      }
    );
    try {
      await f.rootPermission('data', [f.capability], true);
      if (reprepared)
        for (const host of [f.apps.projectsHost!]) {
          const initial = (await host.admitted())!;
          await f.apps.installations.control(initial.scope.owner, initial.installation.id, {
            action: 'enable',
            expectedRevision: initial.installation.controlRevision,
            idempotencyKey: newEntityId()
          });
          await host.tick();
          expect((await host.admitted())!.revision.id).not.toBe(initial.revision.id);
        }
      const request = {
        purpose: 'session-compaction' as const,
        principal: f.run.input.principal!,
        sessionId: f.run.sessionId!,
        audience: 'members' as const,
        snapshotDigest: 'original',
        sections: f.accessRun.input.sessionContext!.sections
      };
      const reader = new SessionEvidenceReader({
        store: f.sessions.store,
        messages: f.messages,
        authorizeSources: async () => [],
        authorizeMaintenanceSources: async (current, entries, _signal, sourceScope) => {
          await f.permissions.withApplicationMaintenanceDependencies(
            current,
            {
              capability: f.capability,
              arguments: f.args,
              evidence: f.evidence,
              source: entries[0]!,
              sourceScope: sourceScope!
            },
            async () => {
              consumed++;
            }
          );
          return [true];
        }
      });
      await reader.validateMaintenance(request);
      expect(selected).toBe(1);
      expect(consumed).toBe(1);
      expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
      await f.grant('deny');
      await expect(reader.validateMaintenance(request)).rejects.toThrow();
      expect(consumed).toBe(1);
    } finally {
      await f.close();
    }
  },
  60000
);

async function maintenanceFixture(
  resolver: NonNullable<ApplicationDependencyResolver['maintenance']> = async () => ({
    dependencies: [{ capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }],
    sourceDigest: 'original-dynamic',
    withRead: async (task) => task()
  }),
  declare = true
) {
  const f = await historicalFixture(undefined, declare, 'dynamic', undefined, false, resolver);
  await f.rootPermission('data', [f.capability], true);
  const request = {
    purpose: 'session-compaction' as const,
    principal: f.run.input.principal!,
    sessionId: f.run.sessionId!,
    audience: 'members' as const,
    snapshotDigest: 'original',
    sections: f.accessRun.input.sessionContext!.sections
  };
  const validate = (
    consume: (
      request: import('@keeco/execution-plane').SessionMaintenanceSourceRequest,
      parent: import('@keeco/execution-plane').ApplicationMaintenanceDependencyParent
    ) => Promise<void>
  ) =>
    new SessionEvidenceReader({
      store: f.sessions.store,
      messages: f.messages,
      authorizeSources: async () => [],
      authorizeMaintenanceSources: async (current, entries, _signal, sourceScope) => {
        await consume(current, {
          capability: f.capability,
          arguments: f.args,
          evidence: f.evidence,
          source: entries[0]!,
          sourceScope: sourceScope!
        });
        return [true];
      }
    }).validateMaintenance(request);
  return { ...f, request, validate };
}

it.each(['scope', 'arguments', 'receipt', 'source-owner', 'source-binding'] as const)(
  'maintenance refuses changed original %s before selection',
  async (change) => {
    let selected = 0,
      consumed = false;
    const f = await maintenanceFixture(async () => {
      selected++;
      return null;
    });
    try {
      await expect(
        f.validate(async (request, parent) => {
          if (change === 'scope') parent.sourceScope = { ...parent.sourceScope };
          if (change === 'arguments') parent.arguments = { question: 'different' };
          if (change === 'receipt')
            parent.evidence = { ...parent.evidence, callId: 'tool:different' };
          if (change === 'source-owner')
            await f.db.query(
              "UPDATE agent_runs SET input=json_set(input,'$.principal.subject.id',?) WHERE id=?",
              [newEntityId(), f.run.id]
            );
          if (change === 'source-binding')
            await f.db.query(
              "UPDATE agent_runs SET binding=json_set(binding,'$.compilerVersion','changed') WHERE id=?",
              [f.run.id]
            );
          await f.permissions.withApplicationMaintenanceDependencies(request, parent, async () => {
            consumed = true;
          });
        })
      ).rejects.toThrow();
      expect(selected).toBe(0);
      expect(consumed).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each(['null', 'broader', 'static', 'missing-declaration'] as const)(
  'maintenance refuses %s original dependency selection',
  async (mode) => {
    let selected = 0,
      consumed = false;
    const f = await maintenanceFixture(async () => {
      selected++;
      if (mode === 'null') return null;
      return {
        ...(mode === 'static' ? { declarationBasis: 'static' as const } : {}),
        dependencies: [
          {
            capability: 'project.files.read',
            arguments: { path: mode === 'broader' ? 'reports/undeclared.csv' : 'reports/input.csv' }
          }
        ],
        sourceDigest: 'retained',
        withRead: async (task) => task()
      };
    }, mode !== 'missing-declaration');
    try {
      await expect(
        f.validate((request, parent) =>
          f.permissions.withApplicationMaintenanceDependencies(request, parent, async () => {
            consumed = true;
          })
        )
      ).rejects.toThrow();
      expect(consumed).toBe(false);
      expect(selected).toBe(mode === 'missing-declaration' ? 0 : 1);
    } finally {
      await f.close();
    }
  },
  60000
);

it('maintenance rejects dependency revocation at the final consumption boundary', async () => {
  const f = await maintenanceFixture();
  try {
    await expect(
      f.validate((request, parent) =>
        f.permissions.withApplicationMaintenanceDependencies(request, parent, async () => {
          await f.grant('deny');
        })
      )
    ).rejects.toThrow('application_maintenance_permission_required');
    await f.grant('allow');
    await f.validate((request, parent) =>
      f.permissions.withApplicationMaintenanceDependencies(request, parent, async () => {})
    );
  } finally {
    await f.close();
  }
}, 60000);

it('maintenance closes dependency permission and SQL before asynchronous selector tail checks', async () => {
  let release!: () => void, entered!: () => void;
  const tail = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await maintenanceFixture(async () => ({
    dependencies: [{ capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }],
    sourceDigest: 'retained',
    withRead: async (task) => {
      const value = await task();
      entered();
      await wait;
      return value;
    }
  }));
  let permission!: Promise<unknown>, write!: Promise<unknown>;
  try {
    await f.db.query('CREATE TABLE maintenance_detached(value TEXT)');
    const operation = f.validate((request, parent) =>
      f.permissions.withApplicationMaintenanceDependencies(request, parent, async () => {
        permission = tail
          .then(() =>
            f.permissions.assertApplicationMaintenanceDependency(
              request,
              parent,
              'project.files.read',
              { path: 'reports/input.csv' }
            )
          )
          .then(
            () => 'escaped',
            (error) => String(error)
          );
        write = tail
          .then(() => f.db.query("INSERT INTO maintenance_detached VALUES ('escaped')"))
          .then(
            () => 'escaped',
            (error) => String(error)
          );
      })
    );
    await tail;
    expect(await permission).not.toBe('escaped');
    expect(await write).not.toBe('escaped');
    release();
    await operation;
    expect((await f.db.query('SELECT * FROM maintenance_detached')).rows).toEqual([]);
  } finally {
    release?.();
    await f.close();
  }
}, 60000);

it.each([
  [false, undefined],
  [true, undefined],
  ['twice', undefined],
  [false, 'result'],
  [false, 'arguments'],
  [true, 'result'],
  ['twice', 'arguments']
] as const)(
  'the production maintenance root consumes original Data bytes (%s, %s) and rechecks file grants without borrowing a Run',
  async (summary, copyPart) => {
    const f = await historicalFixture(undefined, true, 'root-content', copyPart, summary);
    let reader: SessionEvidenceReader | undefined;
    const observedReaders = new Set<SessionEvidenceReader>();
    const original = SessionEvidenceReader.prototype.readMany;
    const observed = vi
      .spyOn(SessionEvidenceReader.prototype, 'readMany')
      .mockImplementation(function (this: SessionEvidenceReader, ...args) {
        observedReaders.add(this);
        return original.apply(this, args);
      });
    try {
      await nativeSessionHistoryContext(f.store, f.host.runtime.agentContext).assemble({
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      });
      observed.mockRestore();
      expect(observedReaders.size).toBe(1);
      reader = [...observedReaders][0];
      expect(reader).toBeDefined();
      const request = {
        purpose: 'session-compaction' as const,
        principal: f.run.input.principal!,
        sessionId: f.run.sessionId!,
        audience: 'members' as const,
        snapshotDigest: 'original',
        sections: f.accessRun.input.sessionContext!.sections
      };
      const runCount = (await f.db.query('SELECT COUNT(*) AS n FROM agent_runs')).rows[0]!.n;
      const validate = createLocalSessionMaintenanceSourceValidator({
        workspaceId: 'personal',
        owner: () => f.host.owners.current(),
        reader: () => reader,
        principal: async (owner) => {
          const result = await (
            await SqliteAuthorityCeilingSource.open(f.db)
          ).ceiling({
            subject: { kind: 'local-owner', ownerId: owner.ownerId },
            workspaceId: 'personal'
          });
          if (!result.ok || !result.facts.localOwnerAuthentication)
            throw new Error('owner proof missing');
          return {
            ...f.run.input.principal!,
            localOwnerAuthentication: result.facts.localOwnerAuthentication
          };
        }
      });
      const { localOwnerAuthentication: originalProof, ...manualPrincipal } = request.principal;
      const manual = {
        ...request,
        principal: { ...manualPrincipal, source: 'http-session' as const },
        audience: 'owner' as const
      };
      await reader!.validateMaintenance(request);
      await validate(manual);
      expect(manual.principal).not.toHaveProperty('localOwnerAuthentication');
      await expect(
        validate({
          ...manual,
          principal: {
            ...manual.principal,
            localOwnerAuthentication: { ...originalProof!, ownerId: newEntityId() }
          }
        })
      ).rejects.toThrow('session_maintenance_access_denied');
      await f.rootPermission('files', ['files.read'], false);
      await expect(reader!.validateMaintenance(request)).rejects.toThrow();
      await expect(validate(manual)).rejects.toThrow();
      await f.rootPermission('files', ['files.read'], true);
      await reader!.validateMaintenance(request);
      await validate(manual);
      expect((await f.db.query('SELECT COUNT(*) AS n FROM agent_runs')).rows[0]!.n).toBe(runCount);
      expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
      expect((await f.store.getRun(f.run.id))!.status).toBe('succeeded');
    } finally {
      observed.mockRestore();
      await f.close();
    }
  },
  60000
);

it('maintenance source enumeration requires the original reader lifetime and current explicit grants', async () => {
  const f = await maintenanceFixture();
  let saved: import('@keeco/execution-plane').ApplicationMaintenanceDependencyParent | undefined;
  try {
    await f.validate(async (request, parent) => {
      saved = parent;
      await f.permissions.assertApplicationMaintenanceSourcePermission(
        request,
        parent.sourceScope,
        'project.files.read',
        { path: 'reports/input.csv' }
      );
      await expect(
        f.permissions.assertApplicationMaintenanceSourcePermission(
          request,
          { ...parent.sourceScope },
          'project.files.read',
          { path: 'reports/input.csv' }
        )
      ).rejects.toThrow('session_maintenance_source_scope_required');
      await f.grant('deny');
      await expect(
        f.permissions.assertApplicationMaintenanceSourcePermission(
          request,
          parent.sourceScope,
          'project.files.read',
          { path: 'reports/input.csv' }
        )
      ).rejects.toThrow('application_maintenance_permission_required');
      await f.grant('allow');
    });
    await expect(
      f.permissions.assertApplicationMaintenanceSourcePermission(
        f.request,
        saved!.sourceScope,
        'project.files.read',
        { path: 'reports/input.csv' }
      )
    ).rejects.toThrow('session_maintenance_source_scope_required');
  } finally {
    await f.close();
  }
}, 60000);

it('retains original historical declarations after real builtin re-preparation without rewriting their scope', async () => {
  const f = await historicalFixture(async () => ({
    dependencies: [{ capability: 'project.files.read', arguments: { path: 'reports/input.csv' } }],
    sourceDigest: 'original-history-selection',
    withRead: async (task) => task()
  }));
  try {
    const before = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
    for (const host of [f.apps.projectsHost!]) {
      const initial = (await host.admitted())!;
      await f.apps.installations.control(initial.scope.owner, initial.installation.id, {
        action: 'enable',
        expectedRevision: initial.installation.controlRevision,
        idempotencyKey: newEntityId()
      });
      await host.tick();
      const after = (await host.admitted())!;
      expect(after.revision.id).not.toBe(initial.revision.id);
      expect(after.installation.controlRevision).toBe(initial.installation.controlRevision + 1);
    }
    let consumed = 0;
    const reader = f.readerFor(async (_run, entries, _signal, _ancestry, scope) => {
      const parent = f.parent(entries[0]!, scope!);
      await f.permissions.withApplicationCallDependencies(f.accessRun, parent, async () => {
        await f.permissions.assertApplicationDependency(
          f.accessRun,
          parent,
          'project.files.read',
          f.leaf
        );
        consumed++;
      });
      return [true];
    });
    await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).resolves.toEqual(
      f.source
    );
    expect(consumed).toBe(1);
    expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual(before);
    const original = before[0]!.scope;
    for (const changed of [
      { ...original, ownerId: newEntityId() },
      { ...original, installationId: newEntityId() },
      { ...original, revisionId: newEntityId() },
      { ...original, versionId: newEntityId() },
      { ...original, controlRevision: original.controlRevision + 1 }
    ])
      expect(
        await applicationPermissionScope(f.apps.applications, 'keeco.data', 'data').current(
          f.owner.ownerId,
          f.capability,
          changed
        )
      ).toBeNull();
    await f.grant('deny');
    await expect(reader.read(f.accessRun, f.source.reference, f.source.digest)).rejects.toThrow();
    expect(consumed).toBe(1);
  } finally {
    await f.close();
  }
}, 60000);

it('does not reuse a prior declaration for an in-flight call after builtin re-preparation', async () => {
  const f = await fixture();
  try {
    await f.grant('allow');
    await f.prepare();
    const parent = { capability: f.capability, arguments: f.args, origin: await f.dispatch() };
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).resolves.toBeTruthy();
    const initial = (await f.apps.projectsHost!.admitted())!;
    await f.apps.installations.control(initial.scope.owner, initial.installation.id, {
      action: 'enable',
      expectedRevision: initial.installation.controlRevision,
      idempotencyKey: newEntityId()
    });
    await f.apps.projectsHost!.tick();
    expect((await f.apps.projectsHost!.admitted())!.revision.id).not.toBe(initial.revision.id);
    await expect(
      f.permissions.assertApplicationDependency(f.run, parent, 'project.files.read', f.leaf)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it.each(['disable', 'version', 'host-race', 'control-race'] as const)(
  'refuses retained project scope after %s',
  async (change) => {
    const f = await fixture();
    try {
      const host = f.apps.projectsHost!;
      const initial = (await host.admitted())!;
      const reference = {
        ownerId: f.owner.ownerId,
        installationId: initial.installation.id,
        revisionId: initial.revision.id,
        versionId: initial.plan.versionId,
        controlRevision: initial.installation.controlRevision
      };
      await f.apps.installations.control(initial.scope.owner, initial.installation.id, {
        action: 'enable',
        expectedRevision: initial.installation.controlRevision,
        idempotencyKey: newEntityId()
      });
      await host.tick();
      const current = (await host.admitted())!;
      expect(await host.retains('project.files.read', reference)).toBe(true);
      const disable = () =>
        f.apps.installations.control(current.scope.owner, current.installation.id, {
          action: 'disable',
          expectedRevision: current.installation.controlRevision,
          idempotencyKey: newEntityId()
        });
      if (change === 'disable') await disable();
      if (change === 'version') {
        const item = (await f.apps.catalog.getItem(current.scope.owner, current.plan.itemId))!;
        await f.apps.catalog.revokeVersion(
          current.scope.owner,
          item.id,
          reference.versionId,
          item.head.revision
        );
      }
      if (change === 'host-race' || change === 'control-race') {
        const original = f.apps.installations.getAdmittedRevision.bind(f.apps.installations);
        let changed = false;
        f.apps.installations.getAdmittedRevision = async (...args) => {
          const revision = await original(...args);
          if (args[3] === reference.revisionId && !changed) {
            changed = true;
            if (change === 'host-race') await host.dispose();
            else await disable();
          }
          return revision;
        };
      }
      // A denied/withdrawn owner may return false or its typed original error.
      expect(await host.retains('project.files.read', reference).catch(() => false)).toBe(false);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each([false, true])(
  'checks the application policy when approving a task (revoked=%s)',
  async (revoked) => {
    const f = await fixture();
    try {
      const key = f.permissions.applicationPolicyKey(f.capability)!;
      const setting = (await f.permissions.snapshot(f.owner.userId, key)).capabilities.find(
        (entry) => entry.id === f.capability
      )!;
      await f.permissions.setMode(
        f.owner.userId,
        {
          capability: f.capability,
          revision: setting.settingsRevision,
          definitionDigest: setting.definitionDigest
        },
        'allow',
        key
      );
      const offer = (await f.permissions.offer(f.run, f.capability, f.args))!;
      expect(offer.settingsRevision).toBeGreaterThan(0);
      const port = new SqliteRunToolApprovalPort(f.db);
      await port.recordPendingApproval({
        runId: f.run.id,
        runtimeSessionId: f.reference.runtimeSessionId,
        callId: 'task-approval',
        toolName: f.capability,
        argumentsDigest: 'a'.repeat(64),
        argumentsJson: JSON.stringify(f.args),
        reason: 'delegation-required',
        writerFence: f.ownership.writerFence,
        expiresAt: new Date(Date.now() + 60000)
      });
      if (revoked) {
        await f.permissions.setMode(
          f.owner.userId,
          {
            capability: f.capability,
            revision: offer.settingsRevision!,
            definitionDigest: setting.definitionDigest
          },
          'deny',
          key
        );
        await expect(
          f.permissions.remember(
            f.run,
            'task-approval',
            'a'.repeat(64),
            f.run.input.principal!,
            permissionDigest(offer),
            true
          )
        ).rejects.toThrow();
        expect(
          (await port.listApprovals(f.run.id)).find((row) => row.callId === 'task-approval')?.status
        ).toBe('pending');
        return;
      }
      await f.permissions.remember(
        f.run,
        'task-approval',
        'a'.repeat(64),
        f.run.input.principal!,
        permissionDigest(offer),
        true
      );
      expect(
        (await port.listApprovals(f.run.id)).find((row) => row.callId === 'task-approval')?.status
      ).toBe('approved');
    } finally {
      await f.close();
    }
  }
);
