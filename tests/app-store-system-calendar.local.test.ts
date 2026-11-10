import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import type { SystemCalendarPort, SystemCalendarReply } from '@keeco/contracts';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

// Real HTTP, owner, policy and installation storage; deterministic native protocol
// exercises control boundaries, not macOS authorization or actual calendar data.
it('requires an installed OS adapter, explicit domain permission and live OS authorization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-os-calendar-'));
  const key = randomBytes(32);
  let permission: SystemCalendarReply['permission'] = 'not-determined';
  let prompts = 0,
    reads = 0;
  let revokeDuringRead = false;
  const port: SystemCalendarPort = async (request) => {
    if (request.action === 'authorize') {
      prompts++;
      permission = 'granted';
    }
    if (request.action === 'list' && permission === 'granted')
      return {
        permission,
        calendars: [{ id: 'native-calendar', title: 'Native calendar', account: 'Local' }]
      };
    if (request.action === 'read' && permission === 'granted') {
      reads++;
      if (revokeDuringRead) permission = 'denied';
      return { permission: 'granted', events: [] };
    }
    return { permission };
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(
      configSchema.parse({
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_os_calendar'
        },
        logging: { level: 'silent' }
      }),
      {
        admissionRuns: true,
        userTerminalHome: join(root, 'home'),
        hostKey: {
          id: 'isolated',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {},
          systemCalendar: port
        }
      }
    );
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_os_calendar=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const items = (await get('/api/v1/app-store/items?category=os-app')).json();
    const calendar = items.find((row: { item: { name: string } }) => row.item.name === '日历');
    expect(calendar.installAvailable).toBe(true);
    expect(
      items
        .filter((row: { item: { name: string } }) => row.item.name !== '日历')
        .every((row: { installAvailable: boolean }) => !row.installAvailable)
    ).toBe(true);
    const plan = await post('/api/v1/app-store/plans', {
      itemId: calendar.item.id,
      versionId: calendar.version.id,
      host: 'desktop',
      versionPolicy: 'fixed',
      configuration: []
    });
    expect(plan.statusCode, plan.body).toBe(200);
    const commit = await post(`/api/v1/app-store/plans/${plan.json().id}/commit`, {
      idempotencyKey: 'isolated-calendar-install'
    });
    expect(commit.statusCode, commit.body).toBe(200);
    const id = commit.json().installation.id;
    const base = `/api/v1/app-store/installations/${id}`;
    await expect
      .poll(async () => (await get(base)).json().installation.realizationState, { timeout: 10000 })
      .toBe('ready');
    expect(prompts).toBe(0);
    const invoke = (payload: object) => post(`${base}/system-calendar`, payload);
    expect((await invoke({ action: 'status' })).json()).toEqual({ permission: 'not-determined' });
    const builtins = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const agendaId = builtins.find((row: { item: { name: string } }) => row.item.name === '日程')
      .item.id;
    const policy = `/api/v1/app-store/items/${agendaId}/permissions`;
    const setPolicy = async (mode: 'allow' | 'deny') => {
      const row = (await get(policy))
        .json()
        .capabilities.find((entry: { id: string }) => entry.id === 'agenda.events.read');
      const response = await post(`${policy}/mode`, {
        capability: row.id,
        mode,
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
      expect(response.statusCode, response.body).toBe(200);
    };
    await setPolicy('deny');
    expect((await invoke({ action: 'authorize' })).statusCode).toBe(403);
    expect(prompts).toBe(0);
    await setPolicy('allow');
    expect((await invoke({ action: 'list' })).json()).toEqual({
      error: { code: 'system_calendar_not-determined' }
    });
    expect((await invoke({ action: 'authorize' })).json()).toEqual({ permission: 'granted' });
    expect(prompts).toBe(1);
    const list = await invoke({ action: 'list' });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().calendars).toHaveLength(1);
    const read = {
      action: 'read',
      calendarId: 'native-calendar',
      from: '2026-11-03T00:00:00.000Z',
      to: '2026-11-04T00:00:00.000Z'
    };
    expect((await invoke(read)).statusCode).toBe(200);
    revokeDuringRead = true;
    expect((await invoke(read)).json()).toEqual({ error: { code: 'system_calendar_denied' } });
    expect(reads).toBe(2);
    const installation = (await get(base)).json().installation;
    const disabled = await post(`${base}/control`, {
      action: 'disable',
      expectedRevision: installation.controlRevision,
      idempotencyKey: 'isolated-calendar-disable'
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect((await invoke({ action: 'authorize' })).statusCode).not.toBe(200);
    expect(prompts).toBe(1);
    const impact = await get(`${base}/uninstall-impact`);
    expect(impact.statusCode, impact.body).toBe(200);
    expect(impact.json()).toMatchObject({
      available: true,
      effects: { sourceContent: 'retained', otherInstallations: 'retained' }
    });
    await expect
      .poll(async () => (await get(base)).json().installation.realizationState, { timeout: 10000 })
      .toBe('disabled');
    // Native service loss does not prevent releasing an existing installation.
    permission = 'unavailable';
    const latest = (await get(base)).json().installation;
    const removed = await post(`${base}/control`, {
      action: 'uninstall',
      expectedRevision: latest.controlRevision,
      idempotencyKey: 'isolated-calendar-uninstall'
    });
    expect(removed.statusCode, removed.body).toBe(200);
    await expect
      .poll(async () => (await get(base)).json().installation.realizationState, { timeout: 10000 })
      .toBe('uninstalled');
    expect(
      (
        await invoke({
          action: 'read',
          calendarId: 'native-calendar',
          from: read.from,
          to: read.to
        })
      ).statusCode
    ).not.toBe(200);
    expect(reads).toBe(2);
  } finally {
    try {
      await host?.app.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 30000);
