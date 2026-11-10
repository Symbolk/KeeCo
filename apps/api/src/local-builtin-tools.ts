import type { ProjectApplicationGuard } from '@keeco/plugins/builtin/projects';
import type { SessionApplicationGuard } from './session-application-policy.js';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { DNSAddressResolver, SafeWebTransport } from '@keeco/websearch';
import { join } from 'node:path';
import { z } from 'zod';
import type { Context } from '@keeco/cordis';
import { nativeToolDispatchQuery, executionValueDigest, type RunStore } from '@keeco/agent-runtime';
import type { configSchema } from '@keeco/config';
type Config = z.infer<typeof configSchema>;
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import { SqliteDocumentStore, createDocumentPlugin } from '@keeco/document';
import {
  SqliteProjectFiles,
  SqliteProjectMaterials,
  type PgProjectFiles
} from '@keeco/plugins/builtin/sessions';
import {
  projectFileNativeTools,
  projectProcessNativeTools,
  projectEnvironmentNativeTools,
  createLocalCodingPlugin
} from '@keeco/plugins/builtin/project-files';
import { projectContextTools, projectGitTools } from '@keeco/plugins/builtin/projects';
import {
  defineBrowserUsePlugin,
  createBrowserUseCordisPlugin,
  createBusinessWebPlugin,
  BusinessWorkflowStore,
  ProviderRegistry
} from '@keeco/plugins/builtin/browser';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';
import { openSqliteInteractionStore, RecoveryService } from '@keeco/interaction-runtime';
import {
  createProjectFileToolsAccess,
  createLocalCodeSandbox,
  createNpmDependencyRuntime,
  createProjectToolsAccess,
  SqliteCapabilityPermissionStorage,
  type CapabilityPermissions
} from '@keeco/execution-plane';
import {
  createArtifactOwnedAttachmentPort,
  createLedgerAuthoritySource,
  createInteractionPermissionBoundary,
  createBrowserToolInvoker,
  ActiveBrowserResources,
  browserNativeToolSpecs,
  ledgerAuthorityFacts,
  createSessionResourceRehydrator,
  type InteractionIdentityDirectory
} from './interaction-compose.js';

/** Local dependencies for the same builtin plugins. No managed-data fallback. */
export async function mountLocalBuiltinTools(input: {
  resolveSystemProxy?: import('@keeco/contracts').HostNetworkResolver;
  db: SqliteDatabase;
  context: Context;
  runs: RunStore;
  permissions: CapabilityPermissions;
  documentAccess: import('@keeco/document').DocumentConsumerGuard;
  projectApplication?: ProjectApplicationGuard;
  sessionApplication?: SessionApplicationGuard;
  artifacts: ArtifactService;
  config: Config;
  root: string;
}) {
  const { db, context, runs, permissions, artifacts, config, root } = input;
  const documents = new SqliteDocumentStore(db);
  await documents.initialize();
  const documentFiber = context.plugin(createDocumentPlugin(documents));
  await documentFiber;
  const files = await SqliteProjectFiles.open(db);
  const materials = await SqliteProjectMaterials.open(db, documents);
  const localFolders = context.localProjectFolders;
  const codeSandbox = localFolders
    ? createLocalCodeSandbox(config.projects?.sandboxImage)
    : undefined;
  const codingFiber = localFolders
    ? context.plugin(
        createLocalCodingPlugin({
          db,
          folders: localFolders,
          directory: join(root, 'coding-snapshots'),
          sandbox: codeSandbox!,
          dependencies: createNpmDependencyRuntime(
            new SafeWebTransport({
              proxyMode: config.websearch.proxyMode,
              proxyUrl: config.websearch.proxyUrl,
              noProxy: config.websearch.noProxy,
              ...(input.resolveSystemProxy
                ? {
                    systemProxy: async (url: string) =>
                      (await input.resolveSystemProxy!(url)).proxyUrl
                  }
                : {}),
              resolver: new DNSAddressResolver(config.websearch.dnsServers)
            })
          )
        })
      )
    : undefined;
  if (codingFiber) await codingFiber;
  const localCoding = context.localCoding;
  const environmentTools = localCoding?.environments
    ? projectEnvironmentNativeTools(() => ({
        async review(input) {
          input.signal?.throwIfAborted();
          const target = await files.target(input.actor, input.sessionId);
          const result = await localCoding.environments!.review(input.actor, target.projectId, {
            ...(input.root ? { root: input.root } : {})
          });
          input.signal?.throwIfAborted();
          return result;
        },
        async prepare(input) {
          const target = await files.target(input.actor, input.sessionId);
          if (!input.runId || !input.callId) throw Error('trusted_execution_identity_required');
          const args = {
            expectedDigest: input.expectedDigest,
            ...(input.root ? { root: input.root } : {})
          };
          return localCoding.environments!.prepare({
            ...input,
            runId: input.runId,
            callId: input.callId,
            projectId: target.projectId,
            validate: async () => {
              const run = await runs.getRun(input.runId!);
              if (
                !run ||
                run.status !== 'running' ||
                !(await runs.revalidateSessionRun?.(run.id))?.ok ||
                !(await permissions.offer(run, 'project.environment.prepare', args))
              )
                throw Error('project_environment_authorization_revoked');
              const current = await files.target(input.actor, input.sessionId);
              if (current.projectId !== target.projectId || current.lifecycle !== 'active')
                throw Error('project_environment_target_changed');
              await localFolders.access(input.actor, target.projectId);
            }
          });
        }
      }))
    : [];
  type FileRepository = Pick<
    PgProjectFiles,
    | 'list'
    | 'read'
    | 'search'
    | 'write'
    | 'edit'
    | 'remove'
    | 'observeNode'
    | 'createDirectory'
    | 'move'
    | 'copy'
    | 'exportTree'
    | 'importTree'
    | 'removeNode'
  >;
  const source = async (
    actor: { tenantId: string; userId: string },
    id: string
  ): Promise<FileRepository> =>
    localFolders && (await localFolders.has(actor, id)) ? localCoding.files : files;
  const routedFiles: FileRepository = {
    observeNode: async (actor, id, path) => (await source(actor, id)).observeNode(actor, id, path),
    createDirectory: async (actor, id, input) =>
      (await source(actor, id)).createDirectory(actor, id, input),
    move: async (actor, id, input) => (await source(actor, id)).move(actor, id, input),
    copy: async (actor, id, input) => (await source(actor, id)).copy(actor, id, input),
    exportTree: async (actor, id, input) => (await source(actor, id)).exportTree(actor, id, input),
    importTree: async (actor, id, snapshot, destination) =>
      (await source(actor, id)).importTree(actor, id, snapshot, destination),
    removeNode: async (actor, id, input) => (await source(actor, id)).removeNode(actor, id, input),
    list: async (actor, id, prefix) => (await source(actor, id)).list(actor, id, prefix),
    read: async (actor, id, path, offset, version) =>
      (await source(actor, id)).read(actor, id, path, offset, version),
    search: async (actor, id, input) => (await source(actor, id)).search(actor, id, input),
    write: async (actor, id, input) => (await source(actor, id)).write(actor, id, input),
    edit: async (actor, id, input) => (await source(actor, id)).edit(actor, id, input),
    remove: async (actor, id, input) => (await source(actor, id)).remove(actor, id, input)
  };
  const projectFiles = createProjectFileToolsAccess(
    {
      files: routedFiles,
      async writeBound(input, projectId) {
        const { native, actor, sessionId, path, content, expectedVersion } = input;
        const args = { path, content, expectedVersion };
        const validate = async () => {
          input.signal?.throwIfAborted();
          const run = await runs.getRun(native.runId);
          const original = await runs.readNativeToolDispatch(native);
          if (
            !run ||
            run.input.sessionContext?.sessionId !== sessionId ||
            run.tenantId !== actor.tenantId ||
            run.input.principal?.subject.kind !== 'user' ||
            run.input.principal.subject.id !== actor.userId ||
            original?.capabilityId !== 'project.files.write' ||
            executionValueDigest(original.arguments) !== executionValueDigest(args) ||
            !(await runs.revalidateSessionRun?.(run.id, sessionId))?.ok
          )
            throw new Error('project_write_dispatch_invalid');
          await permissions.assertCall(run, 'project.files.write', args, native.callId.slice(5));
          const current = await files.target(actor, sessionId);
          if (current.projectId !== projectId || current.lifecycle !== 'active')
            throw new Error('project_execution_target_changed');
          if (!(await runs.readNativeToolDispatch(native)))
            throw new Error('project_write_dispatch_invalid');
        };
        return db.coordinate('agent-run:' + native.runId, () =>
          db.withCommitGuard(
            [{ ...nativeToolDispatchQuery(native, true), expectRows: 1 }],
            async () => {
              await validate();
              if (localCoding && localFolders && (await localFolders.has(actor, projectId)))
                return localCoding.files.writeBound(actor, projectId, args, {
                  native,
                  sessionId,
                  validate
                });
              if (
                localCoding &&
                (
                  await db.query(
                    'SELECT 1 FROM local_folder_write_evidence WHERE run_id=? AND call_id=?',
                    [native.runId, native.callId]
                  )
                ).rows.length
              )
                throw new Error('project_execution_target_changed');
              return files.write(actor, projectId, args);
            }
          )
        );
      },
      target: (actor, id) => files.target(actor, id)
    },
    input.projectApplication
  );
  const codeProcessTools = localCoding
    ? projectProcessNativeTools(() => ({
        projectProcess: {
          async review(input) {
            input.signal?.throwIfAborted();
            const target = await files.target(input.actor, input.sessionId);
            const result = await localCoding.execution.review(input.actor, target.projectId, {
              ...(input.before ? { before: input.before } : {}),
              ...(input.executionId ? { executionId: input.executionId } : {})
            });
            input.signal?.throwIfAborted();
            return result;
          },
          async run(input) {
            const target = await files.target(input.actor, input.sessionId);
            if (!input.runId || !input.callId)
              throw new Error('trusted_execution_identity_required');
            const args = {
              command: input.command,
              ...(input.cwd ? { cwd: input.cwd } : {}),
              ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {})
            };
            const execution = await localCoding.execution.run({
              ...input,
              runId: input.runId,
              callId: input.callId,
              projectId: target.projectId,
              validate: async () => {
                const run = await runs.getRun(input.runId!);
                if (
                  !run ||
                  run.status !== 'running' ||
                  !(await runs.revalidateSessionRun?.(run.id))?.ok ||
                  !(await permissions.offer(run, 'project.process.run', args))
                )
                  throw new Error('project_execution_authorization_revoked');
                const current = await files.target(input.actor, input.sessionId);
                if (current.projectId !== target.projectId || current.lifecycle !== 'active')
                  throw new Error('project_execution_target_changed');
                await localFolders.access(input.actor, target.projectId);
              }
            });
            return {
              ...execution,
              executionContext: {
                kind: 'source-snapshot',
                gitMetadataIncluded: false,
                writesPersisted: false,
                note: 'This execution uses a disposable source snapshot, not the project repository; inspect status and result to determine whether the command actually ran. Git status/diff commands here cannot inspect the real repository. Discover project.git.diff and read its actual patch before claiming changes were reviewed; a file read or manual comparison does not replace that check. These read hints do not grant permission or execute another tool.',
                nextReads: [
                  { tool: 'project.git.diff', arguments: { staged: false } },
                  { tool: 'project.git.diff', arguments: { staged: true } }
                ]
              }
            };
          }
        }
      }))
    : [];
  const localGitTools = localFolders
    ? projectGitTools(() => ({
        projectProcess: {
          ...(localCoding
            ? {
                gitWorkbench: {
                  async review(input) {
                    input.signal?.throwIfAborted();
                    const target = await files.target(input.actor, input.sessionId);
                    switch (input.view) {
                      case 'index':
                        return localCoding.git.indexReview(
                          input.actor,
                          target.projectId,
                          input.signal
                        );
                      case 'commit':
                        return localCoding.git.commitReview(
                          input.actor,
                          target.projectId,
                          input.signal
                        );
                      case 'branches':
                        return localCoding.git.branches(
                          input.actor,
                          target.projectId,
                          input.signal
                        );
                      case 'operation':
                        return localCoding.git.operationReview(
                          input.actor,
                          target.projectId,
                          input.signal
                        );
                      case 'conflict':
                        return localCoding.git.conflict(
                          input.actor,
                          target.projectId,
                          input.path,
                          input.signal
                        );
                    }
                  },
                  async updateIndex({ actor, sessionId, signal, ...change }) {
                    const target = await files.target(actor, sessionId);
                    return localCoding.git.updateIndex(actor, target.projectId, change, signal);
                  },
                  async commitStaged({ actor, sessionId, signal, ...change }) {
                    const target = await files.target(actor, sessionId);
                    return localCoding.git.commit(actor, target.projectId, change, signal);
                  },
                  async changeBranch({ actor, sessionId, signal, ...change }) {
                    const target = await files.target(actor, sessionId);
                    return localCoding.git.changeBranch(actor, target.projectId, change, signal);
                  },
                  async resolveConflict({ actor, sessionId, signal, ...change }) {
                    const target = await files.target(actor, sessionId);
                    return localCoding.git.resolveConflict(actor, target.projectId, change, signal);
                  },
                  async operate({ actor, sessionId, signal, ...change }) {
                    const target = await files.target(actor, sessionId);
                    return localCoding.git.operate(actor, target.projectId, change, signal);
                  }
                } satisfies import('@keeco/plugins/builtin/projects').ProjectGitWorkbenchPort
              }
            : {}),
          async gitStatus(input) {
            input.signal?.throwIfAborted();
            const target = await files.target(input.actor, input.sessionId);
            return (await localFolders.status(input.actor, target.projectId, input.signal)).status;
          },
          async gitDiff(input) {
            input.signal?.throwIfAborted();
            const target = await files.target(input.actor, input.sessionId);
            return (localCoding?.git ?? localFolders).diff(
              input.actor,
              target.projectId,
              input.path,
              input.staged,
              input.signal
            );
          },
          async gitLog(input) {
            input.signal?.throwIfAborted();
            const target = await files.target(input.actor, input.sessionId);
            return localFolders.log(
              input.actor,
              target.projectId,
              input.limit ?? 20,
              input.path,
              input.signal
            );
          },
          async gitCommit() {
            throw new Error('local_project_git_commit_not_enabled');
          }
        }
      })).filter((tool) => tool.id !== 'project.git.commit')
    : [];
  const projects = createProjectToolsAccess(
    {
      materialForRead: (actor, sessionId, materialId) =>
        materials.forRead(actor, sessionId, materialId),
      searchSessions: (actor, sessionId, query, limit) =>
        materials.searchSessions(actor, sessionId, query, limit)
    },
    documents,
    input.documentAccess,
    {
      ...(input.projectApplication ? { projectApplication: input.projectApplication } : {}),
      ...(input.sessionApplication ? { sessionApplication: input.sessionApplication } : {})
    }
  );
  const identity = await SqliteCapabilityPermissionStorage.open(db, runs);
  const accountOf = async (source: Parameters<typeof identity.identity>[0]) => {
    try {
      return (await identity.identity(source)).ownerId;
    } catch {
      return null;
    }
  };
  const directory: InteractionIdentityDirectory = {
    kind: 'local-owner',
    subjectOfAuthentication: async () => null,
    subjectOfUser: accountOf,
    async ownerContextOfSubject(ownerId) {
      const row = (
        await db.query('SELECT owner_user_id FROM host_owners WHERE owner_id=?', [ownerId])
      ).rows[0];
      if (!row) return null;
      try {
        const who = await identity.identity(String(row.owner_user_id));
        return who.ownerId === ownerId
          ? { userId: who.contexts[0]!.id, tenantId: who.contexts[0]!.tenantId }
          : null;
      } catch {
        return null;
      }
    }
  };
  const interactionStore = await openSqliteInteractionStore(db);
  // Drivers cannot survive restart. Fence their old resources and preserve
  // uncertain effects through the shared recovery policy; never replay them.
  const recovery = new RecoveryService({
    store: interactionStore,
    journal: { queryReceipt: async () => null }
  });
  for (const r of await interactionStore.listResourcesByStatuses([
    'requested',
    'provisioning',
    'ready',
    'active',
    'draining'
  ])) {
    const now = new Date();
    await interactionStore.writeTombstone({
      tombstoneId: newEntityId(),
      resourceId: r.id,
      reason: 'local_host_restarted',
      now
    });
    for (const lease of await interactionStore.listActiveLeases())
      if (lease.resourceId === r.id)
        await interactionStore.revokeLease({
          leaseId: lease.id,
          reason: 'local_host_restarted',
          now
        });
    for (const operation of await interactionStore.listOperations({
      resourceId: r.id,
      states: ['accepted', 'dispatched', 'executing', 'awaiting_verification']
    })) {
      if (operation.state === 'accepted')
        await interactionStore.archiveOperation(operation.id, 'local_host_restarted', now);
      else await recovery.reconcile(operation, now);
    }
    const current = await interactionStore.getResource(r.id);
    if (current)
      await interactionStore.transitionResource(
        r.id,
        current.version,
        { status: 'unavailable', statusReason: 'local_host_restarted' },
        now
      );
  }
  await db.migrate('local-browser-host', 1, [
    {
      sql: 'CREATE TABLE local_browser_host(id TEXT PRIMARY KEY, singleton INTEGER NOT NULL UNIQUE CHECK(singleton=1))'
    }
  ]);
  let hostRow = (await db.query('SELECT id FROM local_browser_host WHERE singleton=1')).rows[0];
  if (!hostRow) {
    await db.query('INSERT INTO local_browser_host VALUES(?,1)', [newEntityId()]);
    hostRow = (await db.query('SELECT id FROM local_browser_host WHERE singleton=1')).rows[0]!;
  }
  await db.migrate('native-invocation-identities', 1, [
    {
      sql: 'CREATE TABLE native_invocation_identities(run_id TEXT NOT NULL REFERENCES agent_runs(id),tool_call_id TEXT NOT NULL,capability TEXT NOT NULL,args_digest TEXT NOT NULL,invocation_id TEXT NOT NULL UNIQUE,PRIMARY KEY(run_id,tool_call_id))'
    }
  ]);
  const invocationIdFor = async (i: {
    runId: string;
    callId: string;
    capability: string;
    args: Record<string, unknown>;
  }) =>
    db.coordinate(`native-invocation:${i.runId}:${i.callId}`, async () => {
      const digest = createHash('sha256').update(JSON.stringify(i.args)).digest('hex');
      const row = (
        await db.query(
          'SELECT * FROM native_invocation_identities WHERE run_id=? AND tool_call_id=?',
          [i.runId, i.callId]
        )
      ).rows[0];
      if (row) {
        if (row.capability !== i.capability || row.args_digest !== digest)
          throw new Error('native_invocation_identity_conflict');
        return String(row.invocation_id);
      }
      const id = newEntityId();
      await db.query('INSERT INTO native_invocation_identities VALUES(?,?,?,?,?)', [
        i.runId,
        i.callId,
        i.capability,
        digest,
        id
      ]);
      return id;
    });
  const boundary = createInteractionPermissionBoundary(permissions);
  const attachments = createArtifactOwnedAttachmentPort({ artifacts, identity: directory });
  const browser = await defineBrowserUsePlugin(
    {
      store: interactionStore,
      authoritySource: boundary.authority(
        createLedgerAuthoritySource({ runStore: runs, directory })
      ),
      launchRoot: join(root, 'browser'),
      attachments,
      node: {
        nodeId: String(hostRow.id),
        authorityDomain: config.browserUse?.authorityDomain ?? 'personal-local'
      },
      launch: { headless: config.browserUse?.headless ?? true },
      devServices: config.browserUse?.devServices ?? [],
      capacity: { maxLive: config.browserUse?.maxLiveResourcesPerNode ?? 3 }
    },
    new ProviderRegistry()
  );
  const browserFiber = context.plugin(createBrowserUseCordisPlugin(browser));
  await browserFiber;
  const invoke = boundary.invoker(
    createBrowserToolInvoker({
      permissions,
      invocationIdFor,
      invoke: browser.invoke,
      activeResources: new ActiveBrowserResources(),
      directory,
      recordSessionResource: async (i) =>
        interactionStore.associateSessionResource({ ...i, now: new Date() }),
      rehydrateResource: createSessionResourceRehydrator({
        store: interactionStore,
        kind: 'browser'
      }),
      recordDeliveries: async (i) => {
        for (const f of i.files)
          await interactionStore.recordDelivery({
            deliveryId: newEntityId(),
            callId: i.callId,
            resourceId: i.resourceId,
            ownerSubjectId: i.ownerSubjectId,
            ...f,
            now: new Date()
          });
      }
    })
  );
  const browserTools: BuiltinToolContribution[] = browserNativeToolSpecs().map((spec) => ({
    id: spec.id,
    description: spec.description,
    schema: z.fromJSONSchema(spec.schema) as z.ZodObject,
    sideEffect: spec.sideEffect,
    ...(spec.display ? { display: spec.display } : {}),
    run: async (args, run, signal, dispatch) => invoke(spec.id, args, run, signal, dispatch)
  }));
  const businessWorkflows = new BusinessWorkflowStore(db);
  await businessWorkflows.initialize();
  await businessWorkflows.recover();
  const authorizeBusiness = async (
    run: Parameters<BuiltinToolContribution['run']>[1],
    dispatch: { callId: string },
    args: Record<string, unknown>,
    capability: 'business_web_workflow' | 'business_web_execute'
  ) => {
    const current = await runs.getRun(run.id);
    if (
      !current ||
      current.status !== 'running' ||
      current.barrier.active ||
      !(await runs.revalidateSessionRun?.(run.id))?.ok
    )
      throw new Error('business_execution_authority_invalid');
    await permissions.assertCall(current, capability, args, dispatch.callId);
    const facts = await ledgerAuthorityFacts(current, directory);
    const sessionId = current.input.sessionContext?.sessionId;
    if (!facts || !sessionId) throw new Error('business_session_required');
    return { ownerId: facts.subjectId, sessionId };
  };
  const businessWebFiber = context.plugin(
    createBusinessWebPlugin(
      invoke,
      async (step) => {
        await permissions.assertCall(step.run, 'browser.observe', {}, step.callId);
        const facts = await ledgerAuthorityFacts(step.run, directory);
        const resource = await interactionStore.getResource(step.resourceId);
        if (!facts || resource?.ownerSubjectId !== facts.subjectId)
          throw new Error('business_resource_unavailable');
        await interactionStore.appendResourceEvent(
          step.resourceId,
          {
            type: 'business.step',
            payload: {
              runId: step.run.id,
              callId: step.callId,
              step: step.step,
              title: step.title,
              status: step.status,
              ...(step.reason ? { reason: step.reason } : {})
            }
          },
          new Date()
        );
      },
      {
        store: businessWorkflows,
        authorize: authorizeBusiness,
        async readSource(path, run, dispatch, signal) {
          const sessionId = run.input.sessionContext?.sessionId;
          if (!sessionId) throw new Error('business_session_required');
          const principal = run.input.principal;
          if (!principal || principal.subject.kind !== 'user')
            throw new Error('business_source_unauthorized');
          const actor = { tenantId: principal.tenantId, userId: principal.subject.id };
          let text = '';
          let offset = 0;
          let expectedVersion: number | undefined;
          for (let page = 0; page < 13; page++) {
            signal?.throwIfAborted();
            if (!(await runs.revalidateSessionRun?.(run.id))?.ok)
              throw new Error('business_execution_authority_invalid');
            await permissions.assertCall(
              run,
              'project.files.read',
              { path, offset, ...(expectedVersion === undefined ? {} : { expectedVersion }) },
              dispatch.callId
            );
            const part = await projectFiles.read({
              actor,
              sessionId,
              path,
              offset,
              ...(expectedVersion === undefined ? {} : { expectedVersion }),
              ...(signal ? { signal } : {})
            });
            if (!('text' in part) || typeof part.text !== 'string')
              throw new Error('business_source_text_required');
            expectedVersion = part.file.version;
            text += part.text;
            if (text.length > 256_000) throw new Error('business_source_too_large');
            if (!('nextOffset' in part) || part.nextOffset === null) return text;
            offset = part.nextOffset!;
          }
          throw new Error('business_source_too_large');
        }
      }
    )
  );
  await businessWebFiber;
  return {
    browser,
    attachments,
    nodeId: String(hostRow.id),
    maxLive: config.browserUse?.maxLiveResourcesPerNode ?? 3,
    documents,
    files: routedFiles,
    projectFileTarget: files.target.bind(files),
    localCoding,
    sandboxReadiness: codeSandbox?.readiness,
    materials,
    interactionStore,
    businessWorkflows,
    directory,
    tools: [
      ...projectFileNativeTools(() => ({ projectFiles })),
      ...projectContextTools(() => ({ projects })),
      ...localGitTools,
      ...codeProcessTools,
      ...environmentTools,
      ...browserTools,
      ...context.businessWeb.tools
    ],
    async close() {
      codeSandbox?.readiness.close();
      await businessWebFiber.dispose();
      await browser.close();
      await browserFiber.dispose();
      await codingFiber?.dispose();
      await documentFiber.dispose();
    }
  };
}
