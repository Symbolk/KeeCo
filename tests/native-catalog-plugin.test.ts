import { expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { createNativeAgentCatalogPlugin } from '../packages/plugins/src/builtin/external-agents/catalog-plugin.js';
import { DesktopExternalAgentLibrary } from '../packages/plugins/src/builtin/external-agents/library.js';
import { CodexNativeLibrary } from '../packages/plugins/src/builtin/external-agents/codex-library.js';
import { NativeAgentCatalogLinks } from '../packages/plugins/src/builtin/external-agents/catalog-links.js';
import { SqliteProjects } from '../packages/plugins/src/builtin/sessions/service/src/projects-sqlite.js';
import { projectExternalActivity } from '../packages/plugins/src/builtin/external-agents/presentation.js';
import { openExternalAgentStore } from '../packages/plugins/src/builtin/external-agents/store.js';
import { SqliteSessionStore, SessionItemProjection } from '@keeco/session';
import { SqliteDatabase } from '@keeco/storage/local';
import { SqliteAccountIdentityStore } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

it('Cordis disposal closes protocol clients, drains pending reads and rejects retained ports', async () => {
  const root = new Context();
  let rejectRead!: (error: Error) => void;
  const rpc = {
    request: vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectRead = reject;
        })
    ),
    notify: vi.fn(),
    close: vi.fn(async () => rejectRead?.(new Error('closed')))
  };
  const library = new DesktopExternalAgentLibrary(
    '/unused',
    { codex: new CodexNativeLibrary(async () => rpc) },
    []
  );
  const fiber = root.plugin(
    createNativeAgentCatalogPlugin({
      db: { migrate: async () => {}, query: async () => ({ rows: [] }) } as unknown as Parameters<
        typeof createNativeAgentCatalogPlugin
      >[0]['db'],
      projects: {} as Parameters<typeof createNativeAgentCatalogPlugin>[0]['projects'],
      sessions: {} as Parameters<typeof createNativeAgentCatalogPlugin>[0]['sessions'],
      workspaceId: 'test',
      library
    })
  );
  await fiber;
  const retained = root.nativeAgentCatalog;
  const read = retained.library.read('codex');
  const rejected = expect(read).rejects.toThrow('closed');
  await vi.waitFor(() => expect(rpc.request).toHaveBeenCalled());
  await fiber.dispose();
  await rejected;
  expect(rpc.close).toHaveBeenCalled();
  await expect(retained.library.read('codex')).rejects.toThrow('plugin_closed');
  await expect(
    retained.links.sources({ tenantId: 't', userId: 'u' }, 'session', [])
  ).rejects.toThrow('plugin_closed');
  await root.fiber.dispose();
});

it('only explicitly enabled metadata compatibility readers are available', async () => {
  const library = new DesktopExternalAgentLibrary('/unused', {}, ['workbuddy']);
  expect((await library.read('codex')).state).toBe('unsupported');
  expect((await library.read('workbuddy')).source).toBe('local-metadata');
  await library.close();
});

it('imports structured history once into shared items and keeps the source fenced to its owner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-native-presentation-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  const sessions = new SqliteSessionStore(db, {
    bindSessionRun: async () => ({ outcome: 'run_not_found' })
  });
  const rpc = {
    request: vi.fn(async (method: string) => {
      if (method === 'thread/list') return { data: [{ id: 'native-thread', name: '历史会话' }] };
      if (method === 'project/list') return { data: [] };
      if (method === 'thread/turns/list')
        return { data: [{ id: 'native-turn', status: 'completed' }] };
      if (method === 'thread/items/list')
        return {
          data: [
            {
              turnId: 'native-turn',
              item: { id: 'answer', type: 'agentMessage', phase: 'final_answer', text: '历史结果' }
            },
            {
              turnId: 'native-turn',
              item: {
                id: 'tool',
                type: 'commandExecution',
                command: 'pwd',
                aggregatedOutput: '/isolated',
                exitCode: 0
              }
            },
            {
              turnId: 'native-turn',
              item: {
                id: 'input',
                type: 'userMessage',
                content: [{ type: 'text', text: '历史提问' }]
              }
            }
          ]
        };
      return {};
    }),
    notify: vi.fn(),
    close: vi.fn(async () => {})
  };
  const native = new CodexNativeLibrary(async () => rpc);
  try {
    const accounts = await SqliteAccountIdentityStore.open(db, {
      sessionTtlMs: 60000,
      rememberMeTtlMs: 60000
    });
    const boot = await accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-history-test'
    });
    const user = (
      await db.query(
        'SELECT user_id FROM identity_account_memberships WHERE tenant_id=? AND account_id=?',
        [boot.tenantId, boot.login.principal.authentication.accountId]
      )
    ).rows[0];
    const actor = { tenantId: boot.tenantId, userId: String(user?.user_id) };
    await sessions.initialize();
    const projects = await SqliteProjects.open(db);
    const owner = await openExternalAgentStore(db);
    let available = true;
    const makeLinks = () =>
      new NativeAgentCatalogLinks(
        db,
        projects,
        sessions,
        'test',
        {
          read: () => native.read(),
          history: async (_provider, ref, omitted) =>
            available
              ? native.history(ref, omitted)
              : { state: 'unavailable', messages: [], truncated: false }
        },
        async () => [],
        async (scope, sessionId, history) => {
          for (const value of history.activities ?? [])
            await projectExternalActivity(
              sessions,
              scope,
              await owner.saveActivity(sessionId, null, value)
            );
          return true;
        }
      );
    const links = makeLinks();
    await links.initialize();
    await links.sync(actor, 'codex');
    const sessionId = String(
      (await db.query('SELECT entity_id FROM native_agent_catalog_links WHERE kind=?', ['session']))
        .rows[0]?.entity_id
    );
    expect(
      await links.linkObservedSession(actor, 'codex', {
        externalRef: 'native-thread',
        title: '更新标题',
        projectPath: null
      })
    ).toBe(sessionId);
    const [opened, retried] = await Promise.all([
      links.linkObservedSession(actor, 'codex', {
        externalRef: 'live-new',
        title: '原应用任务',
        projectPath: null
      }),
      links.linkObservedSession(actor, 'codex', {
        externalRef: 'live-new',
        title: '原应用任务',
        projectPath: null
      })
    ]);
    expect(opened).toBe(retried);
    expect(opened).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect((await links.sources(actor, 'session', [opened]))[opened]?.sessionRef).toBe('live-new');
    expect(await links.sources({ ...actor, userId: newEntityId() }, 'session', [opened])).toEqual(
      {}
    );
    expect((await links.history(actor, sessionId))?.projected).toBe(true);
    const readsBefore = rpc.request.mock.calls.filter((x) => x[0] === 'thread/items/list').length;
    await Promise.all([
      links.history(actor, sessionId, true),
      links.history(actor, sessionId, true)
    ]);
    expect(rpc.request.mock.calls.filter((x) => x[0] === 'thread/items/list')).toHaveLength(
      readsBefore + 1
    );
    const projection = new SessionItemProjection({ store: sessions });
    await projection.advance(actor, sessionId);
    const first = await sessions.listItems(actor, sessionId);
    expect(first.map((x) => x.kind)).toEqual(['user_message', 'call', 'agent_message', 'notice']);
    expect(await links.history({ ...actor, userId: newEntityId() }, sessionId)).toBeUndefined();
    expect((await makeLinks().history(actor, sessionId))?.projected).toBe(true);
    await projection.rebuild(actor, sessionId);
    expect((await sessions.listItems(actor, sessionId)).map((x) => x.itemId)).toEqual(
      first.map((x) => x.itemId)
    );
    available = false;
    const unavailable = await links.history(actor, sessionId, true);
    expect(unavailable?.messages.some((item) => item.text === '历史结果')).toBe(true);
    expect(unavailable?.observation).toMatchObject({ state: 'unavailable', refreshAfterMs: 10000 });
    expect(unavailable?.activities?.find((item) => item.kind === 'turn')).toMatchObject({
      status: 'succeeded',
      observation: 'unavailable'
    });
    const restarted = makeLinks();
    await restarted.initialize();
    const restoredWhileOffline = await restarted.history(actor, sessionId);
    expect(restoredWhileOffline?.messages.some((item) => item.text === '历史结果')).toBe(true);
    expect(restoredWhileOffline?.activities?.find((item) => item.kind === 'turn')).toMatchObject({
      status: 'succeeded',
      observation: 'unavailable'
    });
    available = true;
    expect((await links.history(actor, sessionId, true))?.observation?.state).toBe('current');
    expect(rpc.request.mock.calls.map((x) => x[0])).not.toContain('thread/resume');
    const terminal = await owner.saveActivity(sessionId, null, {
      threadId: 'native-thread',
      turnId: 'contract-turn',
      itemRef: 'contract-item',
      kind: 'tool',
      status: 'succeeded'
    });
    const late = await owner.saveActivity(sessionId, null, {
      ...terminal.value,
      status: 'running'
    });
    expect(late.revision).toBe(terminal.revision);
    expect(late.value.status).toBe('succeeded');
  } finally {
    await native.close();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('freezes the native prefix before continuation and keeps it stable after restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-native-presentation-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  const sessions = new SqliteSessionStore(db, {
    bindSessionRun: async () => ({ outcome: 'run_not_found' })
  });
  const nativeHistory = {
    state: 'ready' as const,
    truncated: false,
    messages: [
      { role: 'input' as const, text: 'original question', index: 0 },
      { role: 'agent' as const, text: 'original answer', index: 1 }
    ]
  };
  const native = {
    read: async () => ({
      provider: 'hermes-agent' as const,
      state: 'ready' as const,
      source: 'native-protocol' as const,
      readOnly: true as const,
      canResume: false as const,
      truncated: false,
      projects: [{ path: '/native', name: 'Native' }],
      sessions: [
        {
          externalRef: 'native-session',
          title: 'Original',
          projectPath: '/native',
          updatedAt: null
        }
      ]
    }),
    history: vi.fn(async () => structuredClone(nativeHistory)),
    close: async () => {}
  };
  try {
    const accounts = await SqliteAccountIdentityStore.open(db, {
      sessionTtlMs: 60000,
      rememberMeTtlMs: 60000
    });
    const boot = await accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-history-test'
    });
    const user = (
      await db.query(
        'SELECT user_id FROM identity_account_memberships WHERE tenant_id=? AND account_id=?',
        [boot.tenantId, boot.login.principal.authentication.accountId]
      )
    ).rows[0];
    const actor = { tenantId: boot.tenantId, userId: String(user?.user_id) };
    await sessions.initialize();
    const projects = await SqliteProjects.open(db);
    const makeLinks = () =>
      new NativeAgentCatalogLinks(db, projects, sessions, 'test', {
        read: () => native.read(),
        history: () => native.history()
      });
    const links = makeLinks();
    await links.initialize();
    await links.sync(actor, 'hermes-agent');
    const sessionId = String(
      (await db.query('SELECT entity_id FROM native_agent_catalog_links WHERE kind=?', ['session']))
        .rows[0]?.entity_id
    );
    const initial = await links.history(actor, sessionId);
    expect(initial?.messages).toHaveLength(2);
    nativeHistory.messages.push({ role: 'input', text: 'external addition', index: 2 });
    await links.freezeHistory(actor, sessionId);
    expect((await links.history(actor, sessionId))?.messages).toHaveLength(3);
    nativeHistory.messages.push({ role: 'agent', text: 'KeeCo continuation', index: 3 });
    const restored = makeLinks();
    await restored.initialize();
    expect((await restored.history(actor, sessionId))?.messages).toHaveLength(3);
    expect(await restored.history({ ...actor, userId: newEntityId() }, sessionId)).toBeUndefined();
    expect(native.history).toHaveBeenCalledTimes(2);
  } finally {
    await native.close();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
