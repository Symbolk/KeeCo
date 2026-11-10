import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { SqliteCoreMemory, memoryOrganizationPlugin } from '@keeco/plugins/builtin/memory';
import { modelSelectionPlugin, sealModelDispatchInput } from '@keeco/harness';
import { createModelRoutingPlugin, type ModelSelectionRequest } from '@keeco/execution-plane';
import { SqliteAutomationStore, createAutomationPlugin } from '@keeco/automation';
import { modelRoutingStore } from '../apps/api/src/model-routing.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-runtime-user-paths-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  cleanup.push(() => db.close());
  await ensureTestLocalOwner(db);
  return db;
}
it('reviews organization without writing; CAS protects drafts and history survives', async () => {
  const db = await fixture();
  const scope = { kind: 'personal' as const, id: newEntityId() };
  let authorized = true;
  const core = await SqliteCoreMemory.open(db, async () =>
    authorized ? [{ ...scope, label: 'Personal', writable: true }] : []
  );
  const ctx = new Context();
  const fiber = ctx.plugin(memoryOrganizationPlugin);
  await fiber;
  cleanup.push(() => fiber.dispose());
  const text = 'Prefer concise answers.\n\nPrefer concise answers.\n\n```js\nx()\nx()\n```';
  await core.saveDocument(
    {},
    { scope, commandId: 'initial', expectedRevision: 0, memory: { text }, enabled: true }
  );
  const proposal = await ctx.get('memoryOrganization')!.propose(text, AbortSignal.timeout(1000));
  expect(proposal.changed).toBe(true);
  expect(proposal.proposed.text).toContain('x()\nx()');
  expect((await core.document({}, scope)).memory.text).toBe(text);
  await core.saveDocument(
    {},
    {
      scope,
      commandId: 'concurrent',
      expectedRevision: 1,
      memory: { text: 'New user fact' },
      enabled: true
    }
  );
  await expect(
    core.saveDocument(
      {},
      {
        scope,
        commandId: 'apply-stale',
        expectedRevision: 1,
        memory: proposal.proposed,
        enabled: true
      }
    )
  ).rejects.toMatchObject({ code: 'memory_conflict' });
  expect((await core.history({}, scope)).map((r) => r.revision)).toEqual([2, 1]);
  authorized = false;
  await expect(core.history({}, scope)).rejects.toMatchObject({ code: 'memory_denied' });
});

it('persists model routing, honors observation/explicit modes, deduplicates and rechecks revocation', async () => {
  const db = await fixture();
  const store = await modelRoutingStore({ sqlite: db });
  const accountId = (await ensureTestLocalOwner(db)).ownerId;
  const ctx = new Context();
  const core = ctx.plugin(modelSelectionPlugin);
  await core;
  cleanup.push(() => core.dispose());
  let available = true;
  const fiber = ctx.plugin(
    createModelRoutingPlugin({
      store,
      account: async () => accountId,
      candidates: async () => ({
        role: 'main',
        defaultKey: 'default',
        inputTokens: 100,
        outputTokens: 100,
        requiredCapabilities: [],
        candidates: [
          {
            key: 'default',
            capabilities: [],
            contextWindowTokens: 10000,
            maxOutputTokens: 1000,
            price: { input: 10, output: 10 }
          },
          ...(available
            ? [
                {
                  key: 'candidate',
                  capabilities: [],
                  contextWindowTokens: 10000,
                  maxOutputTokens: 1000,
                  price: { input: 1, output: 1 }
                }
              ]
            : [])
        ]
      })
    })
  );
  await fiber;
  cleanup.push(() => fiber.dispose());
  const service = ctx.get('modelRouting')!;
  const request: ModelSelectionRequest = {
    principal: {
      tenantId: newEntityId(),
      workspaceId: 'test',
      subject: { kind: 'user', id: newEntityId() },
      source: 'http-session',
      delegatedBy: null
    },
    prompt: 'hello',
    role: 'main',
    idempotencyKey: 'first'
  };
  const signal = () => AbortSignal.timeout(2000);
  expect(await service.select(request, signal())).toBeNull();
  await store.save(accountId, {
    mode: 'observe',
    candidates: ['candidate'],
    minimumSavingsRatio: 0.1,
    revision: 0
  });
  expect((await service.select(request, signal()))?.key).toBe('default');
  expect((await store.recent(accountId))[0]?.selected.key).toBe('candidate');
  await expect(
    store.save(accountId, { mode: 'off', candidates: [], minimumSavingsRatio: 0.1, revision: 0 })
  ).rejects.toThrow('conflict');
  await store.save(accountId, {
    mode: 'auto',
    candidates: ['candidate'],
    minimumSavingsRatio: 0.1,
    revision: 1
  });
  const next = { ...request, idempotencyKey: 'second' };
  const [a, b] = await Promise.all([
    service.select(next, signal()),
    service.select(next, signal())
  ]);
  expect(a).toEqual(b);
  expect(a?.key).toBe('candidate');
  expect(await service.select({ ...next, explicitKey: 'default' }, signal())).toBeNull();
  await expect(service.select({ ...next, prompt: 'different' }, signal())).rejects.toThrow(
    'idempotency'
  );
  // A migrated row keeps its original receipt bytes, including the digest under its historical account.
  const legacy = newEntityId();
  await db.query('INSERT INTO identity_accounts(id,created_at) VALUES(?,?)', [
    legacy,
    new Date().toISOString()
  ]);
  await db.query(
    'INSERT INTO host_owner_legacy_accounts(account_id,owner_id,migrated_at) VALUES(?,?,?)',
    [legacy, accountId, new Date().toISOString()]
  );
  const prior = (await store.find(accountId, next.idempotencyKey))!;
  const oldReceipt = {
    ...prior,
    digest: sealModelDispatchInput({
      strategyInput: {
        account: legacy,
        tenant: next.principal.tenantId,
        subject: next.principal.subject,
        prompt: next.prompt,
        session: next.sessionId ?? null,
        role: next.role
      }
    }).requestDigest
  };
  await store.retain(accountId, 'historical', oldReceipt);
  const replay = { ...next, idempotencyKey: 'historical' };
  expect(await service.select(replay, signal())).toEqual(prior.applied);
  expect(await store.find(accountId, 'historical')).toEqual(oldReceipt);
  await expect(service.select({ ...replay, prompt: 'different' }, signal())).rejects.toThrow(
    'idempotency'
  );
  available = false;
  await expect(service.select(next, signal())).rejects.toThrow();
  await expect(service.select(replay, signal())).rejects.toThrow();
  const reopened = await modelRoutingStore({ sqlite: db });
  expect((await reopened.read(accountId)).mode).toBe('auto');
  expect(await reopened.recent(newEntityId())).toEqual([]);
});

it('persists change cursors, coalesces while running, pauses and resumes without duplicate occurrences', async () => {
  const db = await fixture();
  const store = await SqliteAutomationStore.open(db);
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const task = await store.write(actor, {
    name: 'Watch',
    prompt: 'Review changed memory',
    agentId: newEntityId(),
    enabled: true,
    schedule: {
      kind: 'change',
      source: 'memory.document@1',
      resource: 'authorized',
      initialCursor: '1'
    }
  });
  expect(task.enabled).toBe(true);
  expect(task.nextDueAt).toBeNull();
  expect(await store.materializeDue()).toBe(0);
  expect(await store.observeChange(task, '1')).toBe(false);
  expect(
    (await Promise.all([store.observeChange(task, '2'), store.observeChange(task, '2')])).filter(
      Boolean
    )
  ).toHaveLength(1);
  expect(await store.observeChange(task, '3')).toBe(false);
  const restarted = await SqliteAutomationStore.open(db);
  expect(await restarted.observeChange(task, '2')).toBe(false);
  const paused = await store.setEnabled(actor, task.id, false);
  expect(await restarted.observeChange(paused, '3')).toBe(false);
  const resumed = await store.setEnabled(actor, task.id, true);
  expect(await restarted.observeChange(resumed, '3')).toBe(true);
  expect((await store.listRuns(actor)).map((r) => r.status).sort()).toEqual(['pending', 'skipped']);
  expect(await store.listRuns({ ...actor, userId: newEntityId() })).toEqual([]);
});

it('unloads change sources and still permits pausing a task whose source was revoked', async () => {
  const db = await fixture();
  const store = await SqliteAutomationStore.open(db);
  const ctx = new Context();
  const fiber = ctx.plugin(
    createAutomationPlugin({
      store,
      autoPoll: false,
      execution: {
        prepare: async () => ({}),
        find: async () => null,
        start: async () => newEntityId(),
        outcome: async () => ({ status: 'succeeded' })
      }
    })
  );
  await fiber;
  cleanup.push(() => fiber.dispose());
  const source = ctx.plugin({
    name: 'test-change-source',
    inject: ['automation'],
    apply(scope) {
      scope.automation.registerChangeSource({ key: 'test@1', read: async () => '1' });
    }
  });
  await source;
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const task = await ctx.automation.write(actor, {
    name: 'Watch',
    prompt: 'Read',
    agentId: newEntityId(),
    enabled: true,
    schedule: { kind: 'change', source: 'test@1', resource: 'resource' }
  });
  await source.dispose();
  expect((await ctx.automation.setEnabled(actor, task.id, false)).enabled).toBe(false);
  await expect(ctx.automation.setEnabled(actor, task.id, true)).rejects.toMatchObject({
    code: 'automation_source_unavailable'
  });
});
