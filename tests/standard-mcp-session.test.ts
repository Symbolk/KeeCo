import { afterEach, expect, it } from 'vitest';
import { createPluginTarget, type ExecutionPrincipal } from '@keeco/agent-runtime';
import { createMcpPluginExecutorResolver } from '@keeco/protocol-mcp';
import { openComposition } from '@keeco/plugins';
import { Context } from '@keeco/cordis';
import { StandardMcpSession } from '../apps/api/src/standard-mcp-session.js';
import { cordisSessionItems } from '../apps/api/src/cordis-plugin-views.js';
import { resolveSessionPluginComposition } from '../apps/api/src/cordis-session-binding.js';
import {
  activate,
  actor,
  principal,
  approveConnection,
  COMPONENT_ID,
  harness,
  invocationFor,
  loopbackPeer
} from './fixtures/mcp-installed/helpers.js';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
it('distinguishes two installation scopes and rejects ambiguous concurrent selection without treating MCP as a native module', async () => {
  const peer = await loopbackPeer();
  cleanup.push(() => peer.close());
  const h = harness();
  cleanup.push(() => h.owner.close());
  const first = await activate(h, peer);
  const installed = await h.service.install(actor, {
    packageId: first.revision.packageId,
    idempotencyKey: 'second-scope',
    scopeKind: 'user',
    scopeId: actor.subjectId
  });
  await approveConnection(h, installed, first.revision, peer.url);
  const second = await h.service.enable(actor, installed.id, installed.controlVersion);
  const target = createPluginTarget([], undefined, [createMcpPluginExecutorResolver(h.owner)]);
  const session = new StandardMcpSession(
    h.service,
    h.owner,
    h.installedStore,
    target,
    principal.workspaceId
  );
  const read = () => session.catalog({ tenantId: actor.tenantId, userId: actor.subjectId });
  const documents = await read();
  const items = cordisSessionItems(documents);
  expect(new Set(items.map((row) => row.id)).size).toBe(2);
  expect(new Set(items.map((row) => row.installationHandle)).size).toBe(2);
  expect(items.every((row) => row.selection && !('cordis' in row.selection))).toBe(true);
  const user: ExecutionPrincipal = {
    tenantId: actor.tenantId,
    workspaceId: principal.workspaceId,
    subject: { kind: 'user', id: actor.subjectId },
    source: 'http-session',
    delegatedBy: null
  };
  const selections = documents.map((document) => document.sessionExecution!.selection);
  for (const selection of selections)
    expect(await session.compose(user, selection)).toHaveLength(1);
  const application = openComposition(new Context(), []);
  cleanup.push(() => application.dispose());
  const selection = selections.find(
    (item) => 'installationId' in item && item.installationId === first.row.id
  )!;
  const { tools } = await resolveSessionPluginComposition(
    null,
    [target],
    user,
    [{ ...selection, operations: [`${COMPONENT_ID}#echo`] }],
    read,
    application,
    session
  );
  expect(tools).toMatchObject([{ operations: ['echo'] }]);
  const invocation = { ...invocationFor(first.row, first.revision), tool: tools[0]! };
  await expect(h.owner.call(invocation, COMPONENT_ID, 'whoami', {})).rejects.toMatchObject({
    code: 'tool_not_approved'
  });
  expect(peer.calls).toEqual([]);
  expect(
    (await h.owner.call(invocation, COMPONENT_ID, 'echo', { value: 'selected' })).record.state
  ).toBe('succeeded');
  expect(peer.calls).toHaveLength(1);
  await expect(
    resolveSessionPluginComposition(null, [target], user, selections, read, application, session)
  ).rejects.toThrow('多个安装');
  await h.service.disable(actor, second.id, second.controlVersion);
  const after = cordisSessionItems(await read());
  expect(after.find((row) => row.installationHandle === second.id)?.selection).toBeUndefined();
  expect(after.find((row) => row.installationHandle === first.row.id)?.selection).toBeDefined();
});

it('discovers a foreign owner through durable facts, keeps dispatch local, and confirms remote shutdown after disable', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { SqliteDatabase } = await import('@keeco/storage');
  const { SqliteInstalledMcpStore } = await import('@keeco/protocol-mcp');
  const root = await mkdtemp(join(tmpdir(), 'keeco-mcp-two-owners-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  cleanup.push(() => db.close());
  const peer = await loopbackPeer();
  cleanup.push(() => peer.close());
  const installedStore = await SqliteInstalledMcpStore.open(db);
  const h = harness({
    installedStore,
    ownerLeaseTtlMs: 5000,
    ownerLeaseRenewMs: 50,
    limits: { closeTimeoutMs: 1000 }
  });
  cleanup.push(() => h.owner.close());
  const active = await activate(h, peer);
  const api = harness({
    installedStore,
    platformStore: h.platformStore,
    artifacts: h.artifacts,
    secrets: h.secrets,
    intents: h.intents,
    ownerLeaseTtlMs: 5000,
    ownerLeaseRenewMs: 50,
    limits: { closeTimeoutMs: 1000 }
  });
  cleanup.push(() => api.owner.close());
  const target = createPluginTarget([], undefined, [createMcpPluginExecutorResolver(api.owner)]);
  const session = new StandardMcpSession(
    api.service,
    api.owner,
    installedStore,
    target,
    principal.workspaceId
  );
  expect(api.owner.readyComponents()).toEqual([]);
  const docs = await session.catalog({ tenantId: actor.tenantId, userId: actor.subjectId });
  expect(docs[0]?.context.health).toBe('available');
  const selection = docs[0]!.sessionExecution!.selection;
  const bound = await session.compose(
    {
      tenantId: actor.tenantId,
      workspaceId: principal.workspaceId,
      subject: { kind: 'user', id: actor.subjectId },
      source: 'http-session',
      delegatedBy: null
    },
    selection
  );
  expect(bound).toHaveLength(1);
  expect(bound[0]!.executorEpoch).toBeUndefined();
  expect(target.describeCapability(bound[0]!.capability)).toBeNull();
  expect(
    (await session.catalog({ tenantId: actor.tenantId, userId: 'someone-else' })).every(
      (document) => !document.sessionExecution
    )
  ).toBe(true);
  await api.service.disable(actor, active.row.id, active.row.controlVersion);
  expect(
    await installedStore.transact(actor.tenantId, (state) =>
      state.bindings.map((binding) => binding.state)
    )
  ).toEqual(['released']);
  expect(h.owner.readyComponents()).toEqual([]);
  expect(await peer.connections()).toBe(0);
  expect(
    (await session.catalog({ tenantId: actor.tenantId, userId: actor.subjectId }))[0]
      ?.sessionExecution
  ).toBeUndefined();
});
