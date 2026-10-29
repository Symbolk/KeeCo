import { afterEach, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings, companionSettingsSchema } from '@keeco/contracts';
import {
  CompanionSettingsService,
  companionBackfillDue,
  companionNotificationAllowed,
  type CompanionRuntimePorts
} from '@keeco/h2h';
import {
  PersistentCompanionSettings,
  registerCompanionSettingsRoutes
} from '../apps/api/src/companion-settings.js';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  try {
    for (const cleanup of cleanups.reverse()) await cleanup();
  } finally {
    cleanups.length = 0;
  }
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-settings-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  let database = await SqliteDatabase.open(join(directory, 'test.sqlite'));
  cleanups.push(() => database.close());
  // Identity-owned fixture, not a production bootstrap or a second account authority.
  await database.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)');
  const accountId = newEntityId(),
    other = newEntityId();
  await database.query('INSERT INTO identity_accounts(id) VALUES(?),(?)', [accountId, other]);
  const store = await PersistentCompanionSettings.sqlite(database);
  return {
    accountId,
    other,
    store,
    database: () => database,
    async reopen() {
      await database.close();
      database = await SqliteDatabase.open(join(directory, 'test.sqlite'));
      return PersistentCompanionSettings.sqlite(database);
    }
  };
}

function runtime(): CompanionRuntimePorts {
  return {
    available: vi.fn(async () => true),
    model: vi.fn<CompanionRuntimePorts['model']>(async (_account, selection) =>
      selection.mode === 'fixed' ? selection.modelId : 'available-model'
    ),
    information: vi.fn(async () => true),
    observation: vi.fn(async () => true),
    notifications: vi.fn<CompanionRuntimePorts['notifications']>(async () => ['in-app', 'system']),
    skill: vi.fn<CompanionRuntimePorts['skill']>(async (_account, binding) => ({
      installationId: binding.installationId,
      version: binding.strategy === 'fixed' ? binding.version : '1.2.0'
    }))
  };
}

it('persists account configuration across restart; never allocates identity on read', async () => {
  const f = await fixture();
  const original = await f.store.read(f.accountId);
  expect(original).toMatchObject({
    revision: 0,
    updatedAt: null,
    settings: { enabled: false, information: [] }
  });
  expect((await f.database().query('SELECT * FROM companion_settings')).rows).toHaveLength(0);
  const settings = defaultCompanionSettings();
  settings.continuous = true;
  settings.model = { mode: 'fixed', modelId: 'personal/model-a' };
  settings.observation.pollIntervalSeconds = 3600;
  const saved = await f.store.save(f.accountId, { expectedRevision: 0, settings });
  expect(saved).toMatchObject({ accountId: f.accountId, revision: 1, settings });
  expect((await f.store.read(f.other)).revision).toBe(0);
  expect(await (await f.reopen()).read(f.accountId)).toEqual(saved);
});
it('keeps execution authorization across notification edits and fences a changed or restored execution policy', async () => {
  const f = await fixture();
  const settings = defaultCompanionSettings();
  settings.enabled = true;
  const first = await f.store.save(f.accountId, { expectedRevision: 0, settings });
  const notification = await f.store.save(f.accountId, {
    expectedRevision: first.revision,
    settings: {
      ...settings,
      notifications: {
        channels: ['in-app'],
        quietHours: { start: '22:00', end: '08:00', timeZone: 'Asia/Shanghai' }
      }
    }
  });
  expect(notification.revision).toBe(first.revision + 1);
  expect(notification.executionRevision).toBe(first.executionRevision);
  const paused = await f.store.save(f.accountId, {
    expectedRevision: notification.revision,
    settings: { ...notification.settings, enabled: false }
  });
  expect(paused.executionRevision).toBe(first.executionRevision! + 1);
  const restored = await f.store.save(f.accountId, { expectedRevision: paused.revision, settings });
  expect(restored.executionRevision).toBe(first.executionRevision! + 2);
  expect(await (await f.reopen()).read(f.accountId)).toEqual(restored);
});

it('accepts only one concurrent initial write and refuses stale overwrites', async () => {
  const f = await fixture();
  const settings = defaultCompanionSettings();
  const outcomes = await Promise.allSettled([
    f.store.save(f.accountId, { expectedRevision: 0, settings }),
    f.store.save(f.accountId, {
      expectedRevision: 0,
      settings: { ...settings, model: { mode: 'fixed', modelId: 'second' } }
    })
  ]);
  expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
  const before = await f.store.read(f.accountId);
  await expect(f.store.save(f.accountId, { expectedRevision: 0, settings })).rejects.toMatchObject({
    code: 'companion_settings_conflict'
  });
  expect(await f.store.read(f.accountId)).toEqual(before);
});

it('does not replace corrupt persisted settings with defaults or overwrite the evidence', async () => {
  const f = await fixture();
  await f.store.save(f.accountId, { expectedRevision: 0, settings: defaultCompanionSettings() });
  await f
    .database()
    .query('UPDATE companion_settings SET settings=? WHERE account_id=?', ['{broken', f.accountId]);
  await expect(f.store.read(f.accountId)).rejects.toMatchObject({
    code: 'companion_settings_corrupt'
  });
  await expect(
    f.store.save(f.accountId, { expectedRevision: 1, settings: defaultCompanionSettings() })
  ).rejects.toMatchObject({ code: 'companion_settings_corrupt' });
  expect(
    (await f.database().query('SELECT settings FROM companion_settings')).rows[0]?.settings
  ).toBe('{broken');
});

it('authenticates the API, rejects owner injection, and never reports activation without consumers', async () => {
  const f = await fixture();
  let account: string | undefined = f.accountId;
  const app = Fastify();
  cleanups.push(() => app.close());
  registerCompanionSettingsRoutes(app, {
    service: new CompanionSettingsService(f.store, null),
    accountId: () => account
  });
  const path = '/api/v1/personal-companion/settings';
  const post = (body: object) => app.inject({ method: 'POST', url: path, payload: body });
  const body = { expectedRevision: 0, settings: defaultCompanionSettings() };
  const read = await app.inject(path);
  expect(read.headers['cache-control']).toBe('private, no-store');
  expect(read.json().runtime).toEqual({
    state: 'unavailable',
    reason: 'companion_runtime_not_connected'
  });
  expect((await post({ ...body, accountId: f.other })).statusCode).toBe(400);
  expect((await post({ ...body, settings: { ...body.settings, enabled: true } })).statusCode).toBe(
    503
  );
  expect((await f.store.read(f.accountId)).revision).toBe(0);
  expect((await post(body)).json().record.revision).toBe(1);
  expect((await post(body)).statusCode).toBe(409);
  account = f.other;
  expect((await app.inject(path)).json().record.revision).toBe(0);
  account = undefined;
  expect((await app.inject(path)).statusCode).toBe(401);
  expect((await post(body)).statusCode).toBe(401);
});

it('validates frequencies, grant references, quiet hours and Skill bindings strictly', () => {
  const settings = defaultCompanionSettings();
  const invalid = [
    { ...settings, observation: { mode: 'changes', pollIntervalSeconds: 0 } },
    { ...settings, home: { enabled: true, skill: null } },
    { ...settings, information: [{ kind: 'session', resourceId: '*', grantId: null }] },
    { ...settings, notifications: { channels: ['in-app', 'in-app'], quietHours: null } },
    {
      ...settings,
      notifications: {
        channels: [],
        quietHours: { start: '22:00', end: '07:00', timeZone: 'invalid' }
      }
    },
    {
      ...settings,
      notifications: { channels: [], quietHours: { start: '24:00', end: '07:00', timeZone: 'UTC' } }
    },
    { ...settings, model: { mode: 'account-default', modelId: 'injected' } }
  ];
  for (const value of invalid) expect(companionSettingsSchema.safeParse(value).success).toBe(false);
  const source = { kind: 'session' as const, resourceId: newEntityId(), grantId: null };
  expect(
    companionSettingsSchema.safeParse({ ...settings, information: [source, source] }).success
  ).toBe(false);
});

it('rechecks model and source access on preparation and permits pause after revocation', async () => {
  const f = await fixture(),
    ports = runtime();
  const service = new CompanionSettingsService(f.store, ports);
  const settings = defaultCompanionSettings();
  settings.enabled = true;
  settings.model = { mode: 'fixed', modelId: 'chosen-model' };
  settings.information = [{ kind: 'memory', resourceId: newEntityId(), grantId: newEntityId() }];
  await service.save(f.accountId, { expectedRevision: 0, settings });
  expect(await service.prepare(f.accountId, 1)).toMatchObject({
    modelId: 'chosen-model',
    settingsRevision: 1,
    information: settings.information
  });
  vi.mocked(ports.information).mockResolvedValue(false);
  await expect(service.prepare(f.accountId, 1)).rejects.toMatchObject({
    code: 'companion_information_denied'
  });
  vi.mocked(ports.available).mockResolvedValue(false);
  const paused = await service.save(f.accountId, {
    expectedRevision: 1,
    settings: { ...settings, enabled: false }
  });
  expect(paused.record.settings.enabled).toBe(false);
  vi.clearAllMocks();
  expect(await service.prepare(f.accountId, 2)).toBeNull();
  expect(ports.available).not.toHaveBeenCalled();
  expect(ports.model).not.toHaveBeenCalled();
});

it('refuses a concurrent pause while checking an execution policy', async () => {
  const f = await fixture(),
    ports = runtime();
  const service = new CompanionSettingsService(f.store, ports);
  const settings = { ...defaultCompanionSettings(), enabled: true };
  await service.save(f.accountId, { expectedRevision: 0, settings });
  vi.mocked(ports.model).mockImplementationOnce(async () => {
    await service.save(f.accountId, {
      expectedRevision: 1,
      settings: { ...settings, enabled: false }
    });
    return 'available-model';
  });
  await expect(service.prepare(f.accountId, 1)).rejects.toMatchObject({
    code: 'companion_settings_conflict'
  });
});

it('fails closed for unavailable models, unsupported notification channels and source backfill', async () => {
  const f = await fixture(),
    ports = runtime();
  const service = new CompanionSettingsService(f.store, ports);
  const settings = { ...defaultCompanionSettings(), enabled: true };
  vi.mocked(ports.model).mockResolvedValue(null);
  await expect(service.save(f.accountId, { expectedRevision: 0, settings })).rejects.toMatchObject({
    code: 'companion_model_unavailable'
  });
  vi.mocked(ports.model).mockResolvedValue('different-model');
  await expect(
    service.save(f.accountId, {
      expectedRevision: 0,
      settings: { ...settings, model: { mode: 'fixed', modelId: 'requested' } }
    })
  ).rejects.toMatchObject({ code: 'companion_model_unavailable' });
  settings.notifications.channels = ['system'];
  vi.mocked(ports.notifications).mockResolvedValue(['in-app']);
  await expect(service.save(f.accountId, { expectedRevision: 0, settings })).rejects.toMatchObject({
    code: 'companion_notification_unavailable'
  });
  settings.notifications.channels = [];
  settings.observation.mode = 'changes';
  await expect(service.save(f.accountId, { expectedRevision: 0, settings })).rejects.toMatchObject({
    code: 'companion_information_required'
  });
  settings.information = [{ kind: 'calendar', resourceId: newEntityId(), grantId: null }];
  vi.mocked(ports.observation).mockResolvedValue(false);
  await expect(service.save(f.accountId, { expectedRevision: 0, settings })).rejects.toMatchObject({
    code: 'companion_observation_unavailable'
  });
  expect((await f.store.read(f.accountId)).revision).toBe(0);
});

it('binds a Skill version for each preparation and rejects a fixed-version substitution', async () => {
  const f = await fixture(),
    ports = runtime();
  const service = new CompanionSettingsService(f.store, ports);
  const settings = { ...defaultCompanionSettings(), enabled: true };
  const installationId = newEntityId();
  settings.home = { enabled: true, skill: { strategy: 'follow-installed', installationId } };
  await service.save(f.accountId, { expectedRevision: 0, settings });
  expect((await service.prepare(f.accountId, 1))?.homeSkill?.version).toBe('1.2.0');
  vi.mocked(ports.skill).mockResolvedValue({ installationId, version: '1.3.0' });
  expect((await service.prepare(f.accountId, 1))?.homeSkill?.version).toBe('1.3.0');
  settings.home.skill = { strategy: 'fixed', installationId, version: '1.2.0' };
  await expect(service.save(f.accountId, { expectedRevision: 1, settings })).rejects.toMatchObject({
    code: 'companion_skill_unavailable'
  });
  vi.mocked(ports.skill).mockResolvedValue(null);
  await expect(service.prepare(f.accountId, 1)).rejects.toMatchObject({
    code: 'companion_skill_unavailable'
  });
});

it('consumes detection cadence and notification time zone without creating polling or model calls', async () => {
  const f = await fixture(),
    ports = runtime();
  const service = new CompanionSettingsService(f.store, ports);
  const settings = { ...defaultCompanionSettings(), enabled: true };
  settings.information = [{ kind: 'calendar', resourceId: newEntityId(), grantId: null }];
  settings.observation = { mode: 'changes', pollIntervalSeconds: 300 };
  settings.notifications = {
    channels: ['in-app'],
    quietHours: { start: '22:00', end: '07:00', timeZone: 'Asia/Shanghai' }
  };
  await service.save(f.accountId, { expectedRevision: 0, settings });
  const policy = (await service.prepare(f.accountId, 1))!;
  expect(companionBackfillDue(policy, 0, 299999)).toBe(false);
  expect(companionBackfillDue(policy, 0, 300000)).toBe(true);
  expect(companionBackfillDue(policy, 500000, 0)).toBe(false);
  expect(companionBackfillDue(policy, null, 0)).toBe(true);
  expect(companionNotificationAllowed(policy, 'system', new Date('2026-10-25T04:00:00Z'))).toBe(
    false
  );
  expect(companionNotificationAllowed(policy, 'in-app', new Date('2026-10-25T14:00:00Z'))).toBe(
    false
  );
  expect(companionNotificationAllowed(policy, 'in-app', new Date('2026-10-25T22:59:00Z'))).toBe(
    false
  );
  expect(companionNotificationAllowed(policy, 'in-app', new Date('2026-10-25T23:00:00Z'))).toBe(
    true
  );
  policy.observation.mode = 'manual';
  expect(companionBackfillDue(policy, null, 300000)).toBe(false);
});

it('can pause reminders with an unavailable model without changing the execution epoch', async () => {
  const f = await fixture();
  const settings = defaultCompanionSettings();
  settings.enabled = true;
  settings.notifications.channels = ['in-app', 'system'];
  await f.store.save(f.accountId, { expectedRevision: 0, settings });
  const service = new CompanionSettingsService(f.store, null);
  settings.notifications.paused = true;
  const paused = await service.save(f.accountId, { expectedRevision: 1, settings });
  expect(paused.record.executionRevision).toBe(1);
  for (const channel of ['in-app', 'system'] as const)
    expect(companionNotificationAllowed(settings, channel, new Date())).toBe(false);
  const reopened = await f.reopen();
  expect((await reopened.read(f.accountId)).settings.notifications.paused).toBe(true);
  await expect(
    new CompanionSettingsService(reopened, null).save(f.accountId, {
      expectedRevision: 2,
      settings: { ...settings, continuous: true }
    })
  ).rejects.toMatchObject({ code: 'companion_runtime_not_connected' });
});
