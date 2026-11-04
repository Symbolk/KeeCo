import { grantLocalApplicationPermissions } from './helpers/local-application-permissions.js';
import { isolatedHostKey } from './helpers/isolated-host-key.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { defaultCompanionSettings } from '@keeco/contracts';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('uses the authenticated local owner in the actual SQLite host and restores its configuration on restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-host-'));
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_companion_settings'
    },
    personal: { dataRoot: join(directory, 'data') },
    artifacts: { directory: join(directory, 'attachments') },
    logging: { level: 'silent' }
  });
  let host: PersonalLocalRuntime | undefined;
  const hostKey = isolatedHostKey();
  try {
    host = await startPersonalLocal(config, { hostKey, admissionRuns: true });
    const login = await host.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'companion-settings-test'
    });
    const ownerId = login.owner.ownerId;
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_companion_settings=${login.token}`
    };
    const url = '/api/v1/personal-companion/settings';
    expect((await host.app.inject({ url, headers: { host: '127.0.0.1' } })).statusCode).toBe(401);
    const initial = await host.app.inject({ url, headers });
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json().record).toMatchObject({ ownerId, revision: 0 });
    const settings = defaultCompanionSettings();
    settings.observation.pollIntervalSeconds = 1800;
    const saved = await host.app.inject({
      method: 'POST',
      url,
      headers,
      payload: { expectedRevision: 0, settings }
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().runtime.state).toBe('disabled');
    await host.close();
    host = undefined;
    host = await startPersonalLocal(config, { hostKey, admissionRuns: true });
    const restored = await host.app.inject({ url, headers });
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json().record).toEqual(saved.json().record);
    const me = await host.app.inject({ url: '/api/v1/me', headers });
    expect(me.json().ownerId).toBe(ownerId);
    expect(me.json().unavailableFeatures).not.toContain('personalCompanion');
    await grantLocalApplicationPermissions(host, headers, ownerId, 'sessions', [
      'sessions.read',
      'sessions.create',
      'sessions.send'
    ]);
    const copies = await Promise.all(
      [1, 2, 3].map(() =>
        host!.app.inject({
          method: 'POST',
          url: '/api/v1/personal-companion',
          headers,
          payload: {}
        })
      )
    );
    for (const r of copies) expect(r.statusCode, r.body).toBe(200);
    const sessionId = copies[0]!.json().companion.sessionId;
    expect(new Set(copies.map((r) => r.json().companion.sessionId)).size).toBe(1);
    const detail = await host.app.inject({ url: '/api/v1/sessions/' + sessionId, headers });
    expect(detail.json().session.personalCompanion).toBe(true);
    for (const suffix of ['/members', '/project'])
      expect(
        (
          await host.app.inject({
            method: 'POST',
            url: '/api/v1/sessions/' + sessionId + suffix,
            headers,
            payload: {}
          })
        ).statusCode
      ).toBe(409);
    await host.close();
    host = await startPersonalLocal(config, { hostKey, admissionRuns: true });
    expect(
      (await host.app.inject({ url: '/api/v1/personal-companion', headers })).json().companion
        .sessionId
    ).toBe(sessionId);
  } finally {
    try {
      await host?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}, 60000);
