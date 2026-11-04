import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('prepares the original sessions builtin on desktop and opens /session without creating business objects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-sessions-app-')),
    key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_sessions'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    hostProfile: 'desktop' as const,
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
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_sessions=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const sessions = rows.find((r: { item: { name: string } }) => r.item.name === '会话与消息');
    expect(sessions, 'builtin sessions item is listed').toBeTruthy();
    expect(sessions.item.kind).toBe('system-app');
    expect(sessions.version.manifest.hosts).toEqual(['desktop']);
    const permissionPath = `/api/v1/app-store/items/${sessions.item.id}/permissions`;
    const permissions = await get(permissionPath);
    expect(permissions.statusCode, permissions.body).toBe(200);
    expect(
      permissions
        .json()
        .capabilities.map((c: { id: string }) => c.id)
        .sort()
    ).toEqual(['sessions.create', 'sessions.manage', 'sessions.read', 'sessions.send']);
    const database = () => host!.runtime.context.sqliteDatabase;
    const businessCounts = async () => {
      const counts: Record<string, number> = {};
      for (const table of [
        'sessions',
        'session_drafts',
        'session_submissions',
        'session_inputs',
        'agent_runs'
      ]) {
        counts[table] = (
          (await database().query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0] as { n: number }
        ).n;
      }
      return counts;
    };
    // Startup preparation itself must not hide side effects inside a nonzero baseline.
    expect(await businessCounts()).toEqual({
      sessions: 0,
      session_drafts: 0,
      session_submissions: 0,
      session_inputs: 0,
      agent_runs: 0
    });
    // Builtins need no install action: the trusted host must prepare them by itself.
    await expect
      .poll(
        async () =>
          (await get('/api/v1/app-store/installations'))
            .json()
            .find((r: { itemId: string }) => r.itemId === sessions.item.id)?.id ?? null,
        { timeout: 20_000 }
      )
      .toBeTruthy();
    const installationId = (
      (await get('/api/v1/app-store/installations'))
        .json()
        .find((r: { itemId: string }) => r.itemId === sessions.item.id) as { id: string }
    ).id;
    const detail = await get(`/api/v1/app-store/installations/${installationId}`);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().operation.phase).toBe('succeeded');
    expect(detail.json().installation.admissionOpen).toBe(true);
    const implementation = detail.json().effective.revision.evidence.preparation
      .implementations[0] as { entryId: string; name: string; abi: string };
    // Actual Cordis identity, not an invented wrapper (controller-corrected D12).
    expect(implementation.entryId).toBe('personal-local-sessions');
    expect(implementation.name).toBe('@keeco/personal-local-sessions');
    expect(implementation.abi).toBe('keeco-sessions-local-v1');
    const open = await post(`/api/v1/app-store/installations/${installationId}/open`, {});
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json()).toEqual({ path: '/session' });
    expect(await businessCounts()).toEqual({
      sessions: 0,
      session_drafts: 0,
      session_submissions: 0,
      session_inputs: 0,
      agent_runs: 0
    });
    // Real saved/reloaded application policy: deny survives a full host restart.
    const readSetting = async () =>
      (
        (await get(permissionPath)).json() as {
          capabilities: {
            id: string;
            mode: string;
            settingsRevision: number;
            definitionDigest: string;
          }[];
        }
      ).capabilities.find((c) => c.id === 'sessions.read')!;
    const mode = async (value: string) => {
      const row = await readSetting();
      const result = await post(`${permissionPath}/mode`, {
        capability: 'sessions.read',
        mode: value,
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    await mode('deny');
    expect((await readSetting()).mode).toBe('deny');
    await host.close();
    host = await startPersonalLocal(config, options);
    const reloaded = await readSetting();
    expect(reloaded.mode).toBe('deny');
    await mode('allow');
    expect((await readSetting()).mode).toBe('allow');
    expect(await businessCounts()).toEqual({
      sessions: 0,
      session_drafts: 0,
      session_submissions: 0,
      session_inputs: 0,
      agent_runs: 0
    });
  } finally {
    // Root removal must happen even when close() itself fails; original errors propagate.
    try {
      await host?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 120_000);
