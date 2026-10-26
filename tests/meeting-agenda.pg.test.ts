import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';
import { createPgMeetingStore } from '@keeco/plugins/builtin/meeting';
import { createPgAgendaStore } from '@keeco/plugins/builtin/meeting-agenda';

it('keeps online agenda, projects and shared meeting sessions in the authenticated account', async () => {
  const w = await cloudCredentialWorld();
  try {
    const register = (email: string) =>
      w.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email, password: 'Isolated-meeting-agenda-123' }
      });
    const owner = await register('agenda-owner@example.test');
    const other = await register('agenda-other@example.test');
    expect(owner.statusCode).toBe(201);
    expect(other.statusCode).toBe(201);
    const headers = { cookie: w.cookieOf(owner), origin: 'http://localhost' };
    const get = (url: string) => w.app.inject({ url, headers });
    const command = (payload: object, cookie = headers.cookie) =>
      w.app.inject({
        method: 'POST',
        url: '/api/v1/meeting-agenda',
        headers: { ...headers, cookie },
        payload
      });
    expect((await w.app.inject('/api/v1/meeting-agenda/capability')).statusCode).toBe(401);
    const capability = await get('/api/v1/meeting-agenda/capability');
    expect(capability.statusCode, capability.body).toBe(200);
    const concurrent = await Promise.all(
      Array.from({ length: 24 }, () => get('/api/v1/meeting-agenda/capability'))
    );
    for (const response of concurrent) expect(response.statusCode, response.body).toBe(200);
    expect(capability.json()).toMatchObject({
      available: true,
      meetingSession: true,
      nativeLaunch: false
    });
    expect((await get('/api/v1/meeting-agenda/project')).json()).toEqual({ projectId: null });
    const source = await command({ action: 'create-source', provider: 'feishu', label: '日程' });
    expect(source.statusCode, source.body).toBe(200);
    const created = await command({
      action: 'create-event',
      sourceId: source.json().source.id,
      commandKey: 'agenda-request-1',
      event: { title: '产品稳定性讨论' }
    });
    expect(created.statusCode, created.body).toBe(200);
    const eventId = created.json().event.id;
    const [first, repeated] = await Promise.all([
      command({ action: 'prepare-meeting', eventId }),
      command({ action: 'prepare-meeting', eventId })
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(repeated.statusCode, repeated.body).toBe(200);
    const sessionId = first.json().sessionId;
    expect(repeated.json().sessionId).toBe(sessionId);
    const linked = await get(`/api/v1/meeting-agenda/sessions/${sessionId}`);
    expect(linked.statusCode, linked.body).toBe(200);
    expect(linked.json()).toMatchObject({ event: { id: eventId }, nativeLaunch: false });
    expect((await get(`/api/v1/sessions/${sessionId}/meeting`)).json()).toEqual({ meeting: null });
    expect(
      (await command({ action: 'prepare-meeting', eventId }, w.cookieOf(other))).statusCode
    ).toBe(404);
    const hidden = await w.app.inject({
      url: `/api/v1/meeting-agenda/sessions/${sessionId}`,
      headers: { cookie: w.cookieOf(other) }
    });
    expect(hidden.json()).toEqual({ event: null, nativeLaunch: false });
    const saved = await createPgAgendaStore(w.pool).events(owner.json().accountId);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: eventId, meetingBinding: { sessionId, state: 'ready' } });
    const store = createPgAgendaStore(w.pool);
    const accountId = owner.json().accountId;
    const sourceBefore = (await store.sources(accountId))[0]!;
    await expect(
      store.coordinate(accountId, async () => {
        await store.saveSource(accountId, { ...sourceBefore, label: '未提交修改' });
        throw new Error('rollback-check');
      })
    ).rejects.toThrow('rollback-check');
    expect((await store.sources(accountId))[0]?.label).toBe(sourceBefore.label);
    const meetings = createPgMeetingStore(w.pool);
    const nestedReads = await Promise.all(
      Array.from({ length: 24 }, () =>
        meetings.coordinate(
          sessionId,
          async () => (await w.pool.query('SELECT 1 AS value')).rows[0].value
        )
      )
    );
    expect(nestedReads).toEqual(Array(24).fill(1));
  } finally {
    await w.close();
  }
}, 60_000);
