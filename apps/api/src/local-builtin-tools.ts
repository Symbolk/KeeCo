import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { join } from 'node:path';
import { z } from 'zod';
import type { Context } from '@keeco/cordis';
import type { RunStore } from '@keeco/agent-runtime';
import type { configSchema } from '@keeco/config';
type Config = z.infer<typeof configSchema>;
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import { SqliteDocumentStore, createDocumentPlugin } from '@keeco/document';
import { SqliteProjectFiles, SqliteProjectMaterials } from '@keeco/plugins/builtin/sessions';
import { projectFileNativeTools } from '@keeco/plugins/builtin/project-files';
import { projectContextTools } from '@keeco/plugins/builtin/projects';
import {
  defineBrowserUsePlugin,
  createBrowserUseCordisPlugin,
  ProviderRegistry
} from '@keeco/plugins/builtin/browser';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';
import { openSqliteInteractionStore, RecoveryService } from '@keeco/interaction-runtime';
import {
  createProjectFileToolsAccess,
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
  createSessionResourceRehydrator,
  type InteractionAccountDirectory
} from './interaction-compose.js';

/** Local dependencies for the same builtin plugins. No managed-data fallback. */
export async function mountLocalBuiltinTools(input: {
  db: SqliteDatabase;
  context: Context;
  runs: RunStore;
  permissions: CapabilityPermissions;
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
  const projectFiles = createProjectFileToolsAccess({
    files,
    target: (actor, id) => files.target(actor, id)
  });
  const projects = createProjectToolsAccess(
    {
      materialForRead: (actor, sessionId, materialId) =>
        materials.forRead(actor, sessionId, materialId),
      searchSessions: (actor, sessionId, query, limit) =>
        materials.searchSessions(actor, sessionId, query, limit)
    },
    documents
  );
  const identity = await SqliteCapabilityPermissionStorage.open(db, runs);
  const accountOf = async (source: Parameters<typeof identity.identity>[0]) => {
    try {
      return (await identity.identity(source)).accountId;
    } catch {
      return null;
    }
  };
  const directory: InteractionAccountDirectory = {
    accountOfAuthentication: accountOf,
    accountOfUser: accountOf,
    async ownerContextOfAccount(accountId) {
      const row = (
        await db.query(
          "SELECT owner_user_id FROM identity_accounts WHERE id=? AND status='active'",
          [accountId]
        )
      ).rows[0];
      if (!row) return null;
      try {
        const who = await identity.identity(String(row.owner_user_id));
        return who.accountId === accountId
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
            ownerAccountId: i.ownerAccountId,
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
  return {
    browser,
    attachments,
    nodeId: String(hostRow.id),
    maxLive: config.browserUse?.maxLiveResourcesPerNode ?? 3,
    documents,
    files,
    materials,
    interactionStore,
    directory,
    tools: [
      ...projectFileNativeTools(() => ({ projectFiles })),
      ...projectContextTools(() => ({ projects })),
      ...browserTools
    ],
    async close() {
      await browser.close();
      await browserFiber.dispose();
      await documentFiber.dispose();
    }
  };
}
