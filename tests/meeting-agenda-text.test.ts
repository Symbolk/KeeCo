import { expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { newEntityId } from '@keeco/ids';
import { createAgendaService } from '../packages/plugins/src/builtin/meeting-agenda/service.js';
import { parseAgendaTextOutput } from '../packages/plugins/src/builtin/meeting-agenda/text-parser.js';
import { mountMeetingAgenda } from '../apps/api/src/meeting-agenda.js';
import type { AgendaStore } from '../packages/plugins/src/builtin/meeting-agenda/store.js';
import type { AgendaEvent, AgendaSource } from '@keeco/contracts';

const draft = {
  provider: 'tencent-meeting',
  title: '产品评审',
  startsAt: '2026-10-25T14:00:00+08:00',
  endsAt: null,
  joinUrl: 'https://meeting.tencent.com/s/review'
};
function world(generate = vi.fn(async () => JSON.stringify(draft))) {
  const owner = newEntityId();
  const sources: AgendaSource[] = [],
    events: AgendaEvent[] = [];
  let active = true;
  let queue = Promise.resolve();
  const store: AgendaStore = {
    coordinate: async (_account, action) => {
      const result = queue.then(action);
      queue = result.then(
        () => {},
        () => {}
      );
      return result;
    },
    projectId: async () => null,
    saveProjectId: async () => {},
    sources: async () => structuredClone(sources),
    events: async () => structuredClone(events),
    saveSource: async (_id, source) => {
      const i = sources.findIndex((item) => item.id === source.id);
      if (i < 0) sources.push(source);
      else sources[i] = source;
    },
    saveEvent: async (_id, event) => {
      const i = events.findIndex((item) => item.id === event.id);
      if (i < 0) events.push(event);
      else events[i] = event;
    }
  };
  const service = createAgendaService({
    store,
    validateAccount: async (id) => {
      if (id !== owner || !active) throw new Error('denied');
    },
    parseText: generate,
    now: () => new Date('2026-10-24T04:00:00Z')
  });
  return {
    service,
    owner,
    sources,
    events,
    generate,
    revoke: () => {
      active = false;
    }
  };
}
it('parses through the model without writing sources, events, projects or meeting sessions', async () => {
  const w = world();
  const result = await w.service.parseInvitation(w.owner, {
    text: '明天下午两点产品评审 https://meeting.tencent.com/s/review',
    timeZone: 'Asia/Shanghai'
  });
  expect(result.draft).toEqual({ ...draft, startsAt: '2026-10-25T06:00:00.000Z' });
  expect(w.generate).toHaveBeenCalledOnce();
  expect(w.sources).toHaveLength(0);
  expect(w.events).toHaveLength(0);
});
it('does not trust generated links absent from the invitation or retired providers', () => {
  expect(parseAgendaTextOutput(JSON.stringify(draft), '产品评审').joinUrl).toBeNull();
  expect(() =>
    parseAgendaTextOutput(JSON.stringify({ ...draft, provider: 'google' }), '')
  ).toThrow();
  expect(() =>
    parseAgendaTextOutput(JSON.stringify({ ...draft, endsAt: '2026-10-24T01:00:00Z' }), '')
  ).toThrow();
});
it('saves a reviewed card with authoritative IDs, reuses its source, and makes retry idempotent', async () => {
  const w = world();
  const first = await w.service.saveInvitation(w.owner, 'request-1', draft);
  const retry = await w.service.saveInvitation(w.owner, 'request-1', draft);
  expect(retry.event.id).toBe(first.event.id);
  expect(first.event.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
  await w.service.saveInvitation(w.owner, 'request-2', { ...draft, title: '下一场会议' });
  expect(w.sources).toHaveLength(1);
  expect(w.events).toHaveLength(2);
  await expect(
    w.service.saveInvitation(w.owner, 'bad', { ...draft, provider: 'feishu' })
  ).rejects.toThrow('不一致');
  await expect(w.service.saveInvitation(newEntityId(), 'bad', draft)).rejects.toThrow('denied');
});
it('rejects revoked accounts after model completion and allows a retry after invalid output', async () => {
  const w = world();
  w.generate.mockResolvedValueOnce('invalid json');
  await expect(
    w.service.parseInvitation(w.owner, { text: '会议', timeZone: 'Asia/Shanghai' })
  ).rejects.toThrow('未能解析');
  w.generate.mockImplementationOnce(async () => {
    w.revoke();
    return JSON.stringify(draft);
  });
  await expect(
    w.service.parseInvitation(w.owner, { text: '会议', timeZone: 'Asia/Shanghai' })
  ).rejects.toThrow('denied');
  expect(w.events).toHaveLength(0);
});
it('preserves retired records but excludes them from current cards and rejects new writes', async () => {
  const w = world();
  const sourceId = newEntityId();
  w.sources.push({
    id: sourceId,
    provider: 'google',
    label: '历史',
    enabled: true,
    connection: 'manual',
    createdAt: '2026-10-01T00:00:00Z'
  });
  await expect(
    w.service.createSource(w.owner, { provider: 'google', label: '旧来源' })
  ).rejects.toThrow();
  expect(await w.service.snapshot(w.owner)).toEqual({ sources: [], events: [] });
  expect(w.sources).toHaveLength(1);
});
it('enforces origin and account admission on text commands and removes retired authorization routes', async () => {
  const w = world();
  const app = Fastify();
  mountMeetingAgenda(
    app,
    () => w.service,
    () => w.owner
  );
  try {
    const payload = { action: 'parse-invitation', text: '会议', timeZone: 'Asia/Shanghai' };
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/meeting-agenda', payload })).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/meeting-agenda',
          headers: { origin: 'http://localhost' },
          payload
        })
      ).statusCode
    ).toBe(200);
    expect((await app.inject('/api/v1/meeting-agenda/google')).statusCode).toBe(404);
    expect((await app.inject('/api/v1/meeting-agenda/system-calendars')).statusCode).toBe(404);
  } finally {
    await app.close();
    w.service.dispose();
  }
});
