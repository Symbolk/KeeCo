import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('keeps the plugin project and meeting session in native ownership across retries, rename, restart and archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-project-'));
  const key = randomBytes(32);
  let runtime: PersonalLocalRuntime | undefined;
  let headers: Record<string, string> = {};
  const launches: string[] = [];
  const boot = async () => {
    runtime = await startPersonalLocal(
      configSchema.parse({
        calendarConnections: { outlook: { clientId: '11111111-2222-4333-8444-555555555555' } },
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_agenda_project'
        },
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        logging: { level: 'silent' }
      }),
      {
        hostKey: {
          id: 'isolated-agenda-key',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated-agenda-key', key }),
          historical: async () => null,
          close: async () => {},
          openMeetingUrl: async (url) => {
            launches.push(url);
          }
        }
      }
    );
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-agenda'
    });
    headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_agenda_project=${bootstrap.login.token}`
    };
  };
  const get = (url: string) => runtime!.app.inject({ url, headers });
  const post = (url: string, payload: object) =>
    runtime!.app.inject({ method: 'POST', url, headers, payload });
  const command = (payload: object) => post('/api/v1/meeting-agenda', payload);
  try {
    await boot();
    const discovery = await command({ action: 'discover-calendars' });
    expect(discovery.statusCode, discovery.body).toBe(200);
    expect(discovery.json().calendars).toEqual([]);
    expect(discovery.json().providers).toContainEqual({ provider: 'google', state: 'configure' });
    expect(discovery.json().providers).toContainEqual({ provider: 'outlook', state: 'authorize' });
    const nativeStart = await command({ action: 'authorize-outlook' });
    expect(nativeStart.statusCode).toBe(200);
    const authorization = new URL(nativeStart.json().authorizeUrl);
    const callback = new URL(authorization.searchParams.get('redirect_uri')!);
    expect(callback.hostname).toBe('localhost');
    const denied = await runtime!.app.inject({ url: `${callback.pathname}?state=${authorization.searchParams.get('state')}&error=access_denied`, headers: { host: callback.host } });
    // 400 is the callback's rejected consent, proving the alias passed only its exact ingress.
    expect(denied.statusCode).toBe(400);
    expect(denied.headers['content-type']).toContain('text/html');
    expect((await runtime!.app.inject({ url: '/api/public/v1/auth-mode', headers: { host: callback.host } })).statusCode).toBe(403);
    expect((await runtime!.app.inject({ method: 'POST', url: callback.pathname, headers: { host: callback.host } })).statusCode).toBe(403);

    expect((await command({ action: 'connect-calendars', calendars: [] })).statusCode).toBe(400);
    expect((await runtime!.app.inject({ method: 'POST', url: '/api/v1/meeting-agenda', headers: { ...headers, origin: 'https://untrusted.invalid' }, payload: { action: 'discover-calendars' } })).statusCode).toBe(403);
    const feishu = await get('/api/v1/meeting-agenda/feishu');
    expect(feishu.statusCode, feishu.body).toBe(200);
    expect(feishu.json()).toMatchObject({ configured: false, phase: 'idle', connections: [] });
    expect((await get('/api/v1/meeting-agenda/project')).json()).toEqual({ projectId: null });
    const unrelated = await post('/api/v1/projects', {
      name: '日程',
      description: '',
      commandKey: 'user-created-project'
    });
    expect(unrelated.statusCode).toBe(200);
    const opened = await Promise.all(
      Array.from({ length: 4 }, () => command({ action: 'open-project' }))
    );
    for (const response of opened) expect(response.statusCode, response.body).toBe(200);
    const projectId = opened[0]!.json().projectId;
    expect(new Set(opened.map((response) => response.json().projectId)).size).toBe(1);
    expect(projectId).not.toBe(unrelated.json().project.id);
    expect(projectId).toMatch(/^[0-9a-f-]{14}7[0-9a-f-]{21}$/);
    const source = (
      await command({ action: 'create-source', provider: 'google', label: '日历' })
    ).json().source;
    const imported = await command({
      action: 'import',
      sourceId: source.id,
      event: {
        externalId: 'calendar-occurrence',
        title: '方案评审',
        text: 'https://meet.google.com/abc-defg-hij',
        revisionAt: new Date(Date.now() - 1000).toISOString()
      }
    });
    expect(imported.statusCode, imported.body).toBe(200);
    const eventId = imported.json().event.id;
    const prepared = await Promise.all(
      Array.from({ length: 4 }, () => command({ action: 'prepare-meeting', eventId }))
    );
    for (const response of prepared) expect(response.statusCode, response.body).toBe(200);
    const sessionId = prepared[0]!.json().sessionId;
    expect(new Set(prepared.map((response) => response.json().sessionId)).size).toBe(1);
    expect(
      (await get(`/api/v1/projects/${projectId}/sessions`))
        .json()
        .sessions.map((s: { id: string }) => s.id)
    ).toEqual([sessionId]);
    expect(
      (await get(`/api/v1/projects/${unrelated.json().project.id}/sessions`)).json().sessions
    ).toEqual([]);
    const project = (await get(`/api/v1/projects/${projectId}`)).json().project;
    const rename = await post(`/api/v1/projects/${projectId}/update`, {
      expectedRevision: project.revision,
      name: '我的日程',
      description: '',
      lifecycle: 'active'
    });
    expect(rename.statusCode, rename.body).toBe(200);
    await runtime!.close();
    runtime = undefined;
    await boot();
    expect((await command({ action: 'open-project' })).json().projectId).toBe(projectId);
    expect((await command({ action: 'prepare-meeting', eventId })).json().sessionId).toBe(
      sessionId
    );
    expect((await get(`/api/v1/projects/${projectId}`)).json().project.name).toBe('我的日程');
    expect((await get(`/api/v1/meeting-agenda/sessions/${sessionId}`)).json().event.id).toBe(
      eventId
    );
    expect(
      (await command({ action: 'launch-meeting', eventId, sessionId: unrelated.json().project.id }))
        .statusCode
    ).toBe(409);
    for (let index = 0; index < 2; index++)
      expect((await command({ action: 'launch-meeting', eventId, sessionId })).statusCode).toBe(
        200
      );
    expect(launches).toEqual(['https://meet.google.com/abc-defg-hij']);
    const current = (await get(`/api/v1/projects/${projectId}`)).json().project;
    expect(
      (
        await post(`/api/v1/projects/${projectId}/update`, {
          expectedRevision: current.revision,
          name: current.name,
          description: '',
          lifecycle: 'archived'
        })
      ).statusCode
    ).toBe(200);
    expect((await command({ action: 'open-project' })).statusCode).toBe(409);
    expect((await command({ action: 'prepare-meeting', eventId })).statusCode).toBe(409);
    expect((await command({ action: 'launch-meeting', eventId, sessionId })).statusCode).toBe(409);
    expect(launches).toHaveLength(1);
  } finally {
    await runtime?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
