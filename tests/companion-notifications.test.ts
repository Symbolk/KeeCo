import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteAccountIdentityStore } from '@keeco/identity';
import { NotificationService, SqliteNotificationStore } from '@keeco/plugins/notifications';
import { defaultCompanionSettings } from '@keeco/contracts';
import { CompanionNotifications } from '../apps/api/src/companion-notifications.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture(legacy = false) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-companion-notices-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'state.sqlite');
  let db = await SqliteDatabase.open(path);
  cleanup.push(() => db.close());
  let legacyAccountId: string | undefined;
  if (legacy) {
    const accounts = await SqliteAccountIdentityStore.open(db, {
      sessionTtlMs: 60_000,
      rememberMeTtlMs: 60_000
    });
    const login = await accounts.localDefault({ ip: null, userAgent: null });
    legacyAccountId = login.login.principal.authentication.accountId;
  }
  const { tenantId, userId, ownerId, deviceId } = await ensureTestLocalOwner(db);
  for (const sql of [
    'CREATE TABLE sessions(id TEXT PRIMARY KEY,tenant_id TEXT,owner_id TEXT,lifecycle TEXT)',
    'CREATE TABLE session_aliases(session_id TEXT,tenant_id TEXT,source_kind TEXT,source_id TEXT)',
    'CREATE TABLE companion_settings(owner_id TEXT PRIMARY KEY,settings TEXT)',
    'CREATE TABLE session_goals(id TEXT PRIMARY KEY,tenant_id TEXT,session_id TEXT,revision INTEGER,status TEXT,objective TEXT,authorization TEXT,attention TEXT,completion TEXT)',
    'CREATE TABLE session_questions(question_id TEXT PRIMARY KEY,tenant_id TEXT,session_id TEXT,status TEXT,question TEXT,asked_by_run TEXT)',
    'CREATE TABLE agent_runs(id TEXT PRIMARY KEY,tenant_id TEXT,session_id TEXT,status TEXT,input TEXT)',
    'CREATE TABLE session_inputs(tenant_id TEXT,session_id TEXT,input_seq INTEGER,authority_ceiling TEXT,kind TEXT,status TEXT)'
  ])
    await db.query(sql);
  const sessionId = newEntityId(),
    goalId = newEntityId();
  const settings = defaultCompanionSettings();
  settings.enabled = true;
  settings.continuous = true;
  settings.notifications.channels = ['in-app'];
  await db.query("INSERT INTO sessions VALUES(?,?,?,'open')", [sessionId, tenantId, userId]);
  await db.query("INSERT INTO session_aliases VALUES(?,?,'personal-companion',?)", [
    sessionId,
    tenantId,
    ownerId
  ]);
  await db.query('INSERT INTO companion_settings VALUES(?,?)', [ownerId, JSON.stringify(settings)]);
  await db.query("INSERT INTO session_goals VALUES(?,?,?,1,'paused','检查项目',?,?,NULL)", [
    goalId,
    tenantId,
    sessionId,
    JSON.stringify({
      principalId: userId,
      companionPolicy: { ownerId, revision: 1, continuous: true }
    }),
    JSON.stringify({
      kind: 'execution_failed',
      reason: 'execution_unavailable',
      occurredAt: '2026-10-25T00:00:00Z'
    })
  ]);
  const readable = vi.fn(async () => true),
    onError = vi.fn();
  let service = new NotificationService(await SqliteNotificationStore.open(db));
  let managed = NotificationService.managed(
    await SqliteNotificationStore.open(db),
    async () => {
      throw new Error('notification_access_denied');
    },
    async () => {
      await db.query('SELECT id FROM app_notifications LIMIT 0');
    }
  );
  const publisher = (
    now = new Date('2026-10-25T12:00:00Z'),
    system?: import('@keeco/contracts').CompanionNotificationHost
  ) =>
    CompanionNotifications.sqlite(db, {
      notifications: managed.producer,
      ...(system
        ? { system: { ...system, actor: async () => ({ tenantId, userId, ownerId }) } }
        : {}),
      readable,
      onError,
      now: () => now
    });
  return {
    db: () => db,
    tenantId,
    userId,
    ownerId,
    legacyAccountId,
    sessionId,
    goalId,
    settings,
    readable,
    onError,
    publisher,
    managed: () => managed.service,
    deniedConsumer: () =>
      managed.service.forInvocation({
        kind: 'human',
        principal: {
          kind: 'local-owner',
          ownerId,
          deviceId,
          scope: { tenantId, userId },
          proof: { kind: 'loopback', channel: 'trusted-host', verifiedAt: new Date().toISOString() }
        }
      }),
    list: () => service.list(tenantId, userId, 20),
    mark: (id: string) => service.markRead(tenantId, userId, id),
    save: () => db.query('UPDATE companion_settings SET settings=?', [JSON.stringify(settings)]),
    async reopen() {
      await db.close();
      db = await SqliteDatabase.open(path);
      service = new NotificationService(await SqliteNotificationStore.open(db));
      managed.service.dispose();
      managed = NotificationService.managed(
        await SqliteNotificationStore.open(db),
        async () => {
          throw new Error('notification_access_denied');
        },
        async () => {
          await db.query('SELECT id FROM app_notifications LIMIT 0');
        }
      );
    }
  };
}
// A redundant UPSERT keeps the original timestamp but still fires an UPDATE trigger.
const trackDeliveryWrites = async (db: () => SqliteDatabase) => {
  await db().query('CREATE TABLE delivery_writes(kind TEXT NOT NULL)');
  await db().query(
    "CREATE TRIGGER delivery_write_insert AFTER INSERT ON notification_system_delivery BEGIN INSERT INTO delivery_writes(kind) VALUES('insert'); END"
  );
  await db().query(
    "CREATE TRIGGER delivery_write_update AFTER UPDATE ON notification_system_delivery BEGIN INSERT INTO delivery_writes(kind) VALUES('update'); END"
  );
  return async () =>
    (await db().query('SELECT kind FROM delivery_writes')).rows.map((row) => String(row['kind']));
};
it('deduplicates across concurrent publishers and restart, preserving unread/read state and owner boundaries', async () => {
  const f = await fixture();
  await Promise.all([f.publisher().pump(), f.publisher().pump()]);
  let items = await f.list();
  expect(items.data).toHaveLength(1);
  expect(items.unreadCount).toBe(1);
  expect(items.data[0]).toMatchObject({
    title: 'KeeCo执行失败',
    actionRoute: `/session/${f.sessionId}?panel=goals`
  });
  const read = await f.mark(items.data[0]!.id);
  await f.reopen();
  await f.publisher().pump();
  items = await f.list();
  expect(items.data).toHaveLength(1);
  expect(items.unreadCount).toBe(0);
  expect(items.data[0]!.readAt).toEqual(read.readAt);
  const service = new NotificationService(new SqliteNotificationStore(f.db()));
  expect((await service.list(f.tenantId, newEntityId(), 20)).data).toEqual([]);
  await expect(service.markRead(newEntityId(), f.userId, read.id)).rejects.toMatchObject({
    code: 'notification_not_found'
  });
  expect(f.onError).not.toHaveBeenCalled();
  await expect(f.managed().list(f.tenantId, f.userId, 20)).rejects.toThrow();
  await expect(f.managed().markRead(f.tenantId, f.userId, read.id)).rejects.toThrow();
  await expect(
    f.managed().create({
      tenantId: f.tenantId,
      userId: f.userId,
      title: 'untrusted',
      body: '',
      level: 'info',
      actionLabel: '',
      actionRoute: ''
    })
  ).rejects.toThrow();
  // Producer retained the real event even though consumer admission always denies.
  expect((await f.list()).data).toHaveLength(1);
  await expect(f.deniedConsumer().list(f.tenantId, f.userId, 20)).rejects.toThrow(
    'notification_access_denied'
  );
  await expect(f.deniedConsumer().markRead(f.tenantId, f.userId, read.id)).rejects.toThrow(
    'notification_access_denied'
  );
  await f.publisher().pump();
  expect((await f.list()).data).toHaveLength(1);
});
it('defers quiet hours, drops resolved attention, and honors opt-out and fresh audience authorization', async () => {
  const f = await fixture();
  f.settings.notifications.quietHours = { start: '22:00', end: '07:00', timeZone: 'UTC' };
  await f.save();
  await f.publisher(new Date('2026-10-25T01:00:00Z')).pump();
  expect((await f.list()).data).toEqual([]);
  await f.db().query("UPDATE session_goals SET status='active',attention=NULL");
  await f.publisher().pump();
  expect((await f.list()).data).toEqual([]);
  await f
    .db()
    .query("UPDATE session_goals SET status='complete',completion=?", [
      JSON.stringify({ kind: 'agent_reported' })
    ]);
  f.settings.notifications.channels = [];
  await f.save();
  await f.publisher().pump();
  expect((await f.list()).data).toEqual([]);
  f.settings.notifications.channels = ['in-app'];
  await f.save();
  f.readable.mockResolvedValue(false);
  await f.publisher().pump();
  expect((await f.list()).data).toEqual([]);
  f.readable.mockResolvedValue(true);
  await f.publisher().pump();
  expect((await f.list()).data[0]?.title).toBe('KeeCo已报告完成');
  expect(f.onError).not.toHaveBeenCalled();
});
it('notifies only an unresolved question from a companion goal run and delays budget notices until the run settles', async () => {
  const f = await fixture(),
    runId = newEntityId(),
    questionId = newEntityId();
  await f.db().query("UPDATE session_goals SET status='budget_exhausted',attention=NULL");
  await f
    .db()
    .query("INSERT INTO agent_runs VALUES(?,?,?,'running',?)", [
      runId,
      f.tenantId,
      f.sessionId,
      JSON.stringify({ sessionContext: { answeringInputSeq: 2 } })
    ]);
  await f.db().query("INSERT INTO session_inputs VALUES(?,?,2,?,'advance','runtime_received')", [
    f.tenantId,
    f.sessionId,
    JSON.stringify({
      goalContinuation: { goalId: f.goalId },
      companionPolicy: { ownerId: f.ownerId }
    })
  ]);
  await f
    .db()
    .query("INSERT INTO session_questions VALUES(?,?,?,'asked','请确认下一步',?)", [
      questionId,
      f.tenantId,
      f.sessionId,
      runId
    ]);
  await f.publisher().pump();
  expect((await f.list()).data.map((n) => n.title)).toEqual(['KeeCo正在等待你的答复']);
  await f.db().query("UPDATE session_questions SET status='answered'");
  await f.db().query("UPDATE agent_runs SET status='succeeded'");
  await f.publisher().pump();
  expect((await f.list()).data).toHaveLength(1);
  await f.db().query("UPDATE session_inputs SET status='processed'");
  await f.publisher().pump();
  expect((await f.list()).data).toHaveLength(2);
  expect((await f.list()).data[0]?.title).toBe('持续目标已达到预算限制');
  expect(f.onError).not.toHaveBeenCalled();
});

it.each(['mapped', 'foreign', 'mixed'] as const)(
  'resolves historical question policy only through the verified session owner (%s)',
  async (kind) => {
    const f = await fixture(true);
    const stamp = {
      accountId: kind === 'foreign' ? newEntityId() : f.legacyAccountId!,
      ...(kind === 'mixed' ? { ownerId: f.ownerId } : {})
    };
    const evidence = JSON.stringify({
      goalContinuation: { goalId: f.goalId },
      companionPolicy: stamp
    });
    const runId = newEntityId();
    await f.db().query("UPDATE session_goals SET status='active',attention=NULL");
    await f
      .db()
      .query("INSERT INTO agent_runs VALUES(?,?,?,'running',?)", [
        runId,
        f.tenantId,
        f.sessionId,
        JSON.stringify({ sessionContext: { answeringInputSeq: 2 } })
      ]);
    await f
      .db()
      .query("INSERT INTO session_inputs VALUES(?,?,2,?,'advance','runtime_received')", [
        f.tenantId,
        f.sessionId,
        evidence
      ]);
    await f
      .db()
      .query("INSERT INTO session_questions VALUES(?,?,?,'asked','请确认下一步',?)", [
        newEntityId(),
        f.tenantId,
        f.sessionId,
        runId
      ]);
    await f.reopen();
    await f.publisher().pump();
    expect((await f.list()).data).toHaveLength(kind === 'mapped' ? 1 : 0);
    expect(
      (await f.db().query('SELECT authority_ceiling FROM session_inputs')).rows[0]
        ?.authority_ceiling
    ).toBe(evidence);
    expect(f.onError).not.toHaveBeenCalled();
  }
);

it('persists actual native display receipts, preserves pending failures and clears when muted', async () => {
  const f = await fixture();
  f.settings.notifications.channels = ['in-app', 'system'];
  await f.save();
  const batches: import('@keeco/contracts').CompanionNotificationBatch[] = [];
  const host = {
    available: async () => true,
    sync: vi.fn(async (batch: import('@keeco/contracts').CompanionNotificationBatch) => {
      batches.push(batch);
      return {
        supported: true,
        shown: batch.notifications.filter((item) => item.announce).map((item) => item.id),
        failed: []
      };
    })
  };
  await f.publisher(undefined, host).pump();
  expect(batches.at(-1)?.notifications[0]?.announce).toBe(true);
  await f.reopen();
  await f.publisher(undefined, host).pump();
  expect(batches.at(-1)?.notifications[0]?.announce).toBe(false);
  f.settings.notifications.channels = ['in-app'];
  await f.save();
  await f.publisher(undefined, host).pump();
  expect(batches.at(-1)?.notifications).toEqual([]);
});

it('records a failed host call and does not retry each sweep', async () => {
  const f = await fixture();
  f.settings.notifications.channels = ['in-app', 'system'];
  await f.save();
  const sync = vi.fn(async (_batch: import('@keeco/contracts').CompanionNotificationBatch) => {
    throw new Error('isolated host unavailable');
  });
  const host = { available: async () => true, sync };
  await f.publisher(undefined, host).pump();
  expect(
    (await f.db().query('SELECT status FROM notification_system_delivery')).rows[0]?.status
  ).toBe('failed');
  await f.publisher(undefined, host).pump();
  expect(sync.mock.calls[1]?.[0]?.notifications[0]?.announce).toBe(false);
  await f.publisher(new Date('2026-10-25T12:05:00Z'), host).pump();
  expect(sync.mock.calls[2]?.[0]?.notifications[0]?.announce).toBe(true);
  await f.publisher(new Date('2026-10-25T12:05:01Z'), host).pump();
  expect(sync.mock.calls[3]?.[0]?.notifications[0]?.announce).toBe(false);
});

it('persists the first shown and skips the upsert when the host re-reports it', async () => {
  const f = await fixture();
  f.settings.notifications.channels = ['in-app', 'system'];
  await f.save();
  const writes = await trackDeliveryWrites(f.db);
  const host = {
    available: async () => true,
    sync: vi.fn(async (batch: import('@keeco/contracts').CompanionNotificationBatch) => ({
      supported: true,
      // The native host reports every notification it is still displaying.
      shown: batch.notifications.map((item) => item.id),
      failed: []
    }))
  };
  await f.publisher(undefined, host).pump();
  const id = (await f.list()).data[0]!.id;
  expect(await writes()).toEqual(['insert']);
  const first = (await f.db().query('SELECT * FROM notification_system_delivery')).rows[0]!;
  expect(first['status']).toBe('shown');
  await f.reopen();
  await f.publisher(undefined, host).pump();
  // The notification is still batched — only the announce is withheld — and
  // this round's read proved the shown terminal row, so no upsert may run.
  expect(host.sync.mock.calls[1]?.[0]?.notifications).toEqual([
    { id, sessionId: f.sessionId, questionId: null, announce: false }
  ]);
  expect(await writes()).toEqual(['insert']);
  expect((await f.db().query('SELECT * FROM notification_system_delivery')).rows[0]).toEqual(first);
  expect((await f.list()).unreadCount).toBe(1);
  expect(f.onError).not.toHaveBeenCalled();
});

it('still persists an async shown for a fresh failure and ignores receipts outside the batch', async () => {
  const f = await fixture();
  f.settings.notifications.channels = ['in-app', 'system'];
  await f.save();
  const writes = await trackDeliveryWrites(f.db);
  const seen = new Set<string>();
  let reporting = false;
  const host = {
    available: async () => true,
    sync: vi.fn(async (batch: import('@keeco/contracts').CompanionNotificationBatch) => {
      for (const item of batch.notifications) seen.add(item.id);
      return {
        supported: true,
        // The OS shown arrives asynchronously — including for a failed
        // attempt that is still inside its retry hold.
        shown: reporting ? [...seen] : [],
        failed: reporting
          ? []
          : batch.notifications.filter((item) => item.announce).map((item) => item.id)
      };
    })
  };
  await f.publisher(undefined, host).pump();
  expect(await writes()).toEqual(['insert']);
  expect(
    (await f.db().query('SELECT status FROM notification_system_delivery')).rows[0]?.['status']
  ).toBe('failed');
  reporting = true;
  f.readable.mockResolvedValue(false);
  await f.publisher(undefined, host).pump();
  expect(host.sync.mock.calls.at(-1)?.[0]?.notifications).toEqual([]);
  expect(await writes()).toEqual(['insert']);

  f.readable.mockResolvedValue(true);
  await f.publisher(undefined, host).pump();
  expect(host.sync.mock.calls.at(-1)?.[0]?.notifications[0]?.announce).toBe(false);
  expect(await writes()).toEqual(['insert', 'update']);
  expect(
    (await f.db().query('SELECT status FROM notification_system_delivery')).rows[0]?.['status']
  ).toBe('shown');
  await f.publisher(undefined, host).pump();
  expect(await writes()).toEqual(['insert', 'update']);
  expect(f.onError).not.toHaveBeenCalled();
});

it('imports legacy desktop pause once, preserves execution and other accounts, and resumes after restart', async () => {
  const f = await fixture();
  await f
    .db()
    .query('ALTER TABLE companion_settings ADD COLUMN revision INTEGER NOT NULL DEFAULT 7');
  await f
    .db()
    .query(
      'ALTER TABLE companion_settings ADD COLUMN execution_revision INTEGER NOT NULL DEFAULT 3'
    );
  await f
    .db()
    .query(
      "ALTER TABLE companion_settings ADD COLUMN updated_at TEXT NOT NULL DEFAULT '2026-10-28T00:00:00Z'"
    );
  const otherAccount = newEntityId();
  await f
    .db()
    .query('INSERT INTO companion_settings(owner_id,settings) VALUES(?,?)', [
      otherAccount,
      JSON.stringify(f.settings)
    ]);
  let legacyQuiet = true;
  const { CompanionSystemNotifications } =
    await import('../apps/desktop/src/companion-notifications.js');
  const host = new CompanionSystemNotifications({
    supported: () => false,
    legacyQuiet: () => legacyQuiet,
    consumeLegacyQuiet: async () => {
      legacyQuiet = false;
    },
    create: () => {
      throw new Error('OS channel unavailable');
    },
    open: () => {}
  });
  const system = { available: async () => false, sync: host.sync.bind(host) };
  await f.publisher(undefined, system).pump();
  const row = (await f.db().query('SELECT * FROM companion_settings WHERE owner_id=?', [f.ownerId]))
    .rows[0]!;
  expect(JSON.parse(String(row.settings)).notifications.paused).toBe(true);
  expect(row.revision).toBe(8);
  expect(row.execution_revision).toBe(3);
  expect(legacyQuiet).toBe(true); // Host clears only after a later persisted policy acknowledgement.
  const other = (
    await f.db().query('SELECT * FROM companion_settings WHERE owner_id=?', [otherAccount])
  ).rows[0]!;
  expect(JSON.parse(String(other.settings)).notifications.paused).toBe(false);
  expect(other.revision).toBe(7);
  await f.reopen();
  await f.publisher(undefined, system).pump();
  expect(legacyQuiet).toBe(false);
  // Clear the first pre-migration notification, then exercise actual paused production.
  await f.db().query('DELETE FROM app_notifications');
  await f.publisher(undefined, system).pump();
  expect((await f.list()).data).toHaveLength(0);
  f.settings.notifications.paused = false;
  await f.save();
  await f.publisher(undefined, system).pump();
  expect((await f.list()).data).toHaveLength(1);
  expect(
    (await f.db().query('SELECT revision FROM companion_settings WHERE owner_id=?', [f.ownerId]))
      .rows[0]!.revision
  ).toBe(8);
  host.dispose();
});
