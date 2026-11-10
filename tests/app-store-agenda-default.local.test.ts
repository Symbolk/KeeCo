import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { startAgendaReminderPump } from '@keeco/plugins/builtin/meeting-agenda';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('prepares builtin agenda without user installation and consumes one owner/application permission policy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-default-')),
    key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_default_agenda'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host = await startPersonalLocal(config, options);
  try {
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_default_agenda=${boot.token}`
    };
    const get = (url: string) => host.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host.app.inject({ method: 'POST', url, headers, payload });
    const actor = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const agenda = rows.find((row: { item: { name: string } }) => row.item.name === '日程');
    await expect
      .poll(async () => (await get('/api/v1/meeting-agenda')).statusCode, { timeout: 5000 })
      .toBe(200);
    const installed = (await host.runtime.context.appStore.installations.list(actor)).find(
      (item) => item.itemId === agenda.item.id
    )!;
    expect(installed.admissionOpen).toBe(true);
    expect(
      (
        await post('/api/v1/app-store/plans', {
          itemId: agenda.item.id,
          versionId: agenda.version.id,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        })
      ).statusCode
    ).toBe(409);
    expect(
      (
        await post(`/api/v1/app-store/installations/${installed.id}/control`, {
          action: 'uninstall',
          expectedRevision: installed.controlRevision,
          idempotencyKey: 'no-user-uninstall'
        })
      ).statusCode
    ).toBe(409);
    const permissions = `/api/v1/app-store/items/${agenda.item.id}/permissions`;
    expect((await get(`/api/v1/app-store/items/${newEntityId()}/permissions`)).statusCode).toBe(
      403
    );
    const general = await get('/api/v1/account/capability-authorizations');
    expect(
      general.json().capabilities.some((item: { id: string }) => item.id.startsWith('agenda.'))
    ).toBe(false);
    const initial = await get(permissions);
    expect(initial.statusCode, initial.body).toBe(200);
    expect(
      initial
        .json()
        .capabilities.map((item: { id: string }) => item.id)
        .sort()
    ).toEqual([
      'agenda.events.create',
      'agenda.events.delete',
      'agenda.events.read',
      'agenda.events.update'
    ]);
    expect(
      initial.json().capabilities.every((item: { mode: string }) => item.mode === 'unset')
    ).toBe(true);
    const ceiling = await SqliteAuthorityCeilingSource.open(host.runtime.context.sqliteDatabase);
    const batches: import('@keeco/contracts').AgendaReminderBatch[] = [];
    const startPump = () =>
      startAgendaReminderPump(
        host.runtime.context.meetingAgenda,
        {
          account: async () => boot.owner.ownerId,
          sync: async (batch) => {
            batches.push(batch);
            return { supported: true, shown: [], failed: [] };
          }
        },
        async () => {
          const current = await host.owners.current();
          const proof = await ceiling.ceiling({
            subject: { kind: 'local-owner', ownerId: current!.ownerId },
            workspaceId: config.runtime.workspaceId
          });
          if (!proof.ok || !proof.facts.localOwnerAuthentication) throw new Error('missing_owner');
          return {
            kind: 'background',
            principal: {
              ...proof.facts.localOwnerAuthentication,
              scope: { tenantId: current!.tenantId, userId: current!.userId }
            }
          };
        }
      );
    const pump = startPump();
    try {
      await pump.tick();
      expect(batches.at(-1)?.accountId).toBe(boot.owner.ownerId);
    } finally {
      await pump.dispose();
    }
    const read = initial
      .json()
      .capabilities.find((item: { id: string }) => item.id === 'agenda.events.read');
    const deny = await post(`${permissions}/mode`, {
      capability: read.id,
      revision: read.settingsRevision,
      definitionDigest: read.definitionDigest,
      mode: 'deny'
    });
    expect(deny.statusCode, deny.body).toBe(200);
    const stale = await post(`${permissions}/mode`, {
      capability: read.id,
      revision: read.settingsRevision,
      definitionDigest: read.definitionDigest,
      mode: 'allow'
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect((await get('/api/v1/meeting-agenda')).statusCode).toBe(403);
    const deniedPump = startPump();
    try {
      await deniedPump.tick();
      expect(batches.at(-1)?.accountId).toBeNull();
    } finally {
      await deniedPump.dispose();
    }
    const persisted = (await get(permissions))
      .json()
      .capabilities.find((item: { id: string }) => item.id === read.id);
    expect(persisted.mode).toBe('deny');
    expect(
      (
        await post(`${permissions}/mode`, {
          capability: 'files.read',
          revision: 0,
          definitionDigest: read.definitionDigest,
          mode: 'allow'
        })
      ).statusCode
    ).toBe(403);
    const stored = await host.runtime.context.sqliteDatabase.query(
      'SELECT executor_key FROM account_capability_settings WHERE capability=?',
      [read.id]
    );
    expect(stored.rows).toEqual([{ executor_key: `application:${agenda.item.id}` }]);
    await post(`${permissions}/mode`, {
      capability: read.id,
      revision: persisted.settingsRevision,
      definitionDigest: persisted.definitionDigest,
      mode: 'unset'
    });
    expect(
      (
        await post('/api/v1/meeting-agenda', {
          action: 'create-personal-event',
          commandKey: 'builtin-default-event',
          event: {
            title: '本机日程',
            startsAt: '2026-12-01T10:00:00+08:00',
            endsAt: '2026-12-01T11:00:00+08:00'
          }
        })
      ).statusCode
    ).toBe(200);
    const changedRetry = await post('/api/v1/meeting-agenda', {
      action: 'create-personal-event',
      commandKey: 'builtin-default-event',
      event: {
        title: '修改后的日程',
        startsAt: '2026-12-02T10:00:00+08:00',
        endsAt: '2026-12-02T11:00:00+08:00'
      }
    });
    expect(changedRetry.statusCode, changedRetry.body).toBe(409);
    expect((await get('/api/v1/meeting-agenda')).json().events[0].title).toBe('本机日程');
    const unchangedRetry = await post('/api/v1/meeting-agenda', {
      action: 'create-personal-event',
      commandKey: 'builtin-default-event',
      event: {
        title: '本机日程',
        startsAt: '2026-12-01T10:00:00+08:00',
        endsAt: '2026-12-01T11:00:00+08:00'
      }
    });
    const retrySnapshot = (await get('/api/v1/meeting-agenda')).json();
    expect(unchangedRetry.statusCode).toBe(200);
    expect(retrySnapshot.events).toHaveLength(1);
    expect(unchangedRetry.json().event.id).toBe(retrySnapshot.events[0].id);
    process.stdout.write(
      JSON.stringify({
        evidence: 'changed-command-retry',
        changedStatus: changedRetry.statusCode,
        conflictCode: changedRetry.json().error.code,
        unchangedStatus: unchangedRetry.statusCode,
        eventId: unchangedRetry.json().event.id,
        eventCount: retrySnapshot.events.length,
        retainedTitle: retrySnapshot.events[0].title
      }) + '\n'
    );

    // A historical stop remains meaningful across startup; only explicit owner recovery reopens it.
    await host.runtime.context.appStore.installations.control(actor, installed.id, {
      action: 'disable',
      expectedRevision: installed.controlRevision,
      idempotencyKey: 'historical-stop'
    });
    await host.close();
    host = await startPersonalLocal(config, options);
    expect((await get('/api/v1/meeting-agenda')).statusCode).toBe(409);
    await expect
      .poll(
        async () =>
          (await host.runtime.context.appStore.management.installation(actor, installed.id))
            .operation.phase
      )
      .toBe('succeeded');
    const recovered = await post(`${permissions}/recover`, {});
    expect(recovered.statusCode, recovered.body).toBe(200);
    await expect.poll(async () => (await get('/api/v1/meeting-agenda')).statusCode).toBe(200);
    expect((await get('/api/v1/meeting-agenda')).json().events).toHaveLength(1);
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
