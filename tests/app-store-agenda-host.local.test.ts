import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AppStoreAgendaHost } from '../packages/plugins/dist/composition/app-store-agenda-host.js';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('prepares the actual agenda service on this device and rejects unsupported domains before creating intent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-host-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_agenda_host'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'terminal-home'),
    hostKey: {
      id: 'isolated-agenda-host',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  let releaseWrite: (() => void) | undefined;
  try {
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'isolated-agenda-host'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_agenda_host=${boot.token}`
    };
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const rows = (
      await host.app.inject({ url: '/api/v1/app-store/items?category=builtin-app', headers })
    ).json();
    const agenda = rows.find((r: { item: { name: string } }) => r.item.name === '日程');
    expect(agenda.version.manifest.presentation?.body).toBeTruthy();
    expect(agenda.version.manifest.presentation?.media[0]?.url).toBe(
      '/app-store/agenda/2026.11.01.3/create-event.png'
    );
    const input = {
      itemId: agenda.item.id,
      versionId: agenda.version.id,
      host: 'desktop',
      versionPolicy: 'fixed',
      configuration: []
    };
    const scope = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    await expect
      .poll(async () => !!(await host!.runtime.context.appStore.agendaHost!.admitted()), {
        timeout: 5000
      })
      .toBe(true);
    const id = (await host.runtime.context.appStore.installations.list(scope)).find(
      (item) => item.itemId === agenda.item.id
    )!.id;
    const detail = () =>
      host!.runtime.context.appStore.management.installation(
        { kind: 'local-owner', id: boot.owner.ownerId },
        id
      );
    await expect
      .poll(async () => (await detail()).operation.phase, { timeout: 3000 })
      .toBe('succeeded');
    const ready = await detail();
    expect(ready.installation.admissionOpen).toBe(true);
    expect(ready.effective?.revision.evidence.preparation?.target.hostId).toBe(boot.owner.deviceId);
    expect(ready.effective?.revision.evidence.preparation?.implementations[0]?.entryId).toBe(
      'keeco-meeting-agenda'
    );
    const open = await post(`/api/v1/app-store/installations/${id}/open`, {});
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json()).toEqual({ path: '/session/agenda' });
    const opened = await post('/api/v1/meeting-agenda', { action: 'open-project' });
    expect(opened.statusCode, opened.body).toBe(200);
    const payload = {
      action: 'create-personal-event',
      commandKey: 'manual-agenda-event',
      event: {
        title: '独立日程',
        startsAt: '2026-12-01T10:00:00+08:00',
        endsAt: '2026-12-01T11:00:00+08:00'
      }
    };
    const created = await post('/api/v1/meeting-agenda', payload);
    expect(created.statusCode, created.body).toBe(200);
    expect((await post('/api/v1/meeting-agenda', payload)).json().event.id).toBe(
      created.json().event.id
    );
    const snapshot = await host.app.inject({ url: '/api/v1/meeting-agenda', headers });
    expect(snapshot.statusCode, snapshot.body).toBe(200);
    expect(snapshot.json().events.map((e: { id: string }) => e.id)).toEqual([
      created.json().event.id
    ]);
    expect(
      (await post('/api/v1/meeting-agenda', { action: 'discover-calendars' })).statusCode
    ).toBe(503);
    const firstIncarnation =
      ready.effective!.revision.evidence.preparation!.implementations[0]!.incarnation;
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect
      .poll(
        async () =>
          (await detail()).effective?.revision.evidence.preparation?.implementations[0]
            ?.incarnation,
        { timeout: 3000 }
      )
      .not.toBe(firstIncarnation);
    expect(
      (await post('/api/v1/meeting-agenda', { action: 'open-project' })).json().projectId
    ).toBe(opened.json().projectId);
    const current = await detail();
    const database = host.runtime.context.sqliteDatabase;
    const originalTransaction = database.transaction.bind(database);
    let paused = false;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
      releaseWrite = resolve;
    });
    const query = vi.spyOn(database, 'transaction').mockImplementation(async (statements) => {
      if (statements.some(({ sql }) => sql.includes('INSERT INTO meeting_agenda_events'))) {
        paused = true;
        await wait;
      }
      return originalTransaction(statements);
    });
    const late = post('/api/v1/meeting-agenda', { ...payload, commandKey: 'suspended-write' }).then(
      (response) => response
    );
    await expect.poll(() => paused).toBe(true);
    await host.runtime.context.appStore.installations.control(scope, id, {
      action: 'disable',
      expectedRevision: current.installation.controlRevision,
      idempotencyKey: 'disable-agenda'
    });
    release();
    const lateResult = await late;
    query.mockRestore();
    expect(lateResult.statusCode, lateResult.body).toBe(409);
    expect((await post('/api/v1/meeting-agenda', payload)).statusCode).toBe(409);
    expect((await host.app.inject({ url: '/api/v1/meeting-agenda', headers })).statusCode).toBe(
      409
    );
    expect(
      (await host.runtime.context.sqliteDatabase.query('SELECT id FROM meeting_agenda_events')).rows
    ).toHaveLength(1);
    // A newly started consumer must clean up owned bindings with the domain unavailable.
    const store = host.runtime.context.appStore;
    const originalHost = store.agendaHost!.host;
    await store.agendaHost!.dispose();
    const unavailableHost = new AppStoreAgendaHost(
      store.catalog,
      store.installations,
      store.nativeSource,
      {
        ...originalHost,
        probe: async () => {
          throw new Error('domain stopped');
        }
      }
    );
    try {
      await unavailableHost.tick();
      expect((await detail()).operation.phase).toBe('succeeded');
      expect((await detail()).installation.realizationState).toBe('disabled');
    } finally {
      await unavailableHost.dispose();
    }
    const other = rows.find((r: { item: { name: string } }) => r.item.name === '文档');
    const before = await host.runtime.context.sqliteDatabase.query(
      'SELECT id FROM store_install_plans'
    );
    const unsupported = await post('/api/v1/app-store/plans', {
      ...input,
      itemId: other.item.id,
      versionId: other.version.id
    });
    expect(unsupported.statusCode).toBe(409);
    expect(
      (await host.runtime.context.sqliteDatabase.query('SELECT id FROM store_install_plans')).rows
    ).toEqual(before.rows);
  } finally {
    releaseWrite?.();
    vi.restoreAllMocks();
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
