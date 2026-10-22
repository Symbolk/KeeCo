import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { newEntityId } from '@keeco/ids';
import type { SessionStore } from '@keeco/plugins/builtin/sessions';
import { Context } from '@keeco/cordis';
import { createMeetingPlugin, createSqliteMeetingStore } from '@keeco/plugins/builtin/meeting';
import { mountSessionMeetings } from '../apps/api/src/session-meetings.js';

const closes: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-meeting-test-'));
  closes.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  closes.push(() => db.close());
  const actor = { accountId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() };
  const sessionId = newEntityId();
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  await db.query('INSERT INTO identity_accounts(id) VALUES(?)', [actor.accountId]);
  let role = 'owner';
  let lifecycle = 'open';
  const audio = new Set<string>();
  let answer: (text: string) => void = () => {};
  const generate = vi.fn(
    async (_actor: unknown, _model: string, _prompt: string, _job: string, signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        answer = resolve;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      })
  );
  const sessions = {
    getSession: async (_scope: unknown, id: string) =>
      id === sessionId ? { id, lifecycle } : null,
    listMemberships: async () =>
      role ? [{ principalType: 'human', principalId: actor.userId, role, status: 'active' }] : []
  } as unknown as SessionStore;
  let app = Fastify();
  let unload = async () => {};
  const boot = async () => {
    app = Fastify();
    app.addHook('preHandler', async (request) => {
      request.localActor = actor;
    });
    const root = new Context();
    root.provide('sqliteDatabase', db);
    root.provide('personalLocalSessions', { store: sessions });
    const plugin = root.plugin(
      createMeetingPlugin({
        store: await createSqliteMeetingStore(db),
        sessions,
        generate,
        verifyAudio: async (_actor, id) => {
          if (!audio.has(id)) throw new Error('not owned');
        }
      })
    );
    await plugin;
    unload = () => plugin.dispose();
    app.addHook('onClose', async () => {
      await plugin.dispose();
    });
    const owner = mountSessionMeetings(
      app,
      () => root.meeting,
      () => actor
    );
    return owner;
  };
  let owner = await boot();
  closes.push(() => app.close());
  const path = `/api/v1/sessions/${sessionId}/meeting`;
  return {
    actor,
    allowAudio: (id: string) => audio.add(id),
    sessionId,
    unload: () => unload(),
    calls: async () => (await db.query('SELECT * FROM session_meeting_calls', [])).rows,
    generate,
    answer: (text: string) => answer(text),
    role: (value: string) => {
      role = value;
    },
    lifecycle: (value: string) => {
      lifecycle = value;
    },
    get: () => app.inject({ url: path }),
    post: (payload: object, origin = true) =>
      app.inject({
        method: 'POST',
        url: path,
        headers: origin ? { origin: 'http://localhost' } : {},
        payload
      }),
    context: () => owner.context(actor, sessionId),
    restart: async () => {
      await app.close();
      owner = await boot();
    }
  };
}
const digest = (text: string) =>
  JSON.stringify({
    notes: [{ text, sources: [1] }],
    overview: [],
    decisions: [],
    actions: [],
    questions: []
  });
it('retains immutable observed capture interruptions across restart and later recording', async () => {
  const w = await world();
  const started = (await w.post({ action: 'start' })).json().meeting;
  const interruption = { captureId: started.captureId, atMs: 2500, reason: 'speech' };
  const state = { action: 'state', status: 'interrupted', durationMs: 2500, interruption };
  expect(
    (await w.post({ ...state, interruption: { ...interruption, captureId: newEntityId() } }))
      .statusCode
  ).toBe(400);
  expect(
    (await w.post({ ...state, interruption: { ...interruption, atMs: 3000 } })).statusCode
  ).toBe(400);
  expect((await w.post(state)).statusCode).toBe(200);
  expect((await w.post(state)).statusCode).toBe(200);
  expect(
    (await w.post({ ...state, interruption: { ...interruption, reason: 'device' } })).statusCode
  ).toBe(409);
  await w.restart();
  expect((await w.get()).json().meeting.captureIssues).toEqual([interruption]);
  await w.post({ action: 'start' });
  await w.post({ action: 'append', position: 1, elapsedMs: 2600, text: '恢复后的原文' });
  expect((await w.get()).json().meeting.captureIssues).toEqual([interruption]);
  expect(JSON.stringify(await w.context())).toContain('captureIssues');
});
it('allocates capture identities and binds immutable recoverable audio segments idempotently', async () => {
  const w = await world();
  const captureId = (await w.post({ action: 'start' })).json().meeting.captureId;
  expect(captureId).toMatch(/^[\da-f-]{14}7[\da-f-]{21}$/);
  const id = newEntityId();
  w.allowAudio(id);
  const segment = { captureId, sequence: 0, startMs: 0, endMs: 1000, complete: false };
  expect(
    (await w.post({ action: 'audio', id, segment: { ...segment, captureId: newEntityId() } }))
      .statusCode
  ).toBe(409);
  const saved = await w.post({ action: 'audio', id, segment });
  expect(saved.statusCode).toBe(200);
  expect(saved.json().meeting.audioSegments).toEqual([{ ...segment, attachmentId: id }]);
  expect((await w.post({ action: 'audio', id, segment })).json().meeting.audioIds).toEqual([id]);
  expect(
    (await w.post({ action: 'audio', id, segment: { ...segment, complete: true } })).statusCode
  ).toBe(409);
  await w.restart();
  expect((await w.get()).json().meeting.audioSegments[0].complete).toBe(false);
  const next = (await w.post({ action: 'start' })).json().meeting.captureId;
  expect(next).not.toBe(captureId);
});
it('processes a long backlog in durable batches and only finalizes after the last source', async () => {
  const w = await world();
  await w.post({ action: 'start' });
  for (let position = 1; position <= 4; position += 1) {
    expect(
      (
        await w.post({
          action: 'append',
          position,
          elapsedMs: position * 1000,
          text: String(position).repeat(20000)
        })
      ).statusCode
    ).toBe(200);
  }
  await w.post({ action: 'state', status: 'ended', durationMs: 5000 });
  expect((await w.post({ action: 'analyze', modelId: 'test-model' })).statusCode).toBe(200);
  await vi.waitFor(() => expect(w.generate).toHaveBeenCalledTimes(1));
  const first = w.generate.mock.calls[0]![2];
  expect(first).not.toContain('会议录音已停止');
  expect(first).not.toContain('4'.repeat(20000));
  // Reject evidence beyond this batch even when it exists in the full recording.
  w.answer(
    JSON.stringify({
      notes: [],
      overview: [],
      decisions: [],
      actions: [],
      questions: [],
      requirements: [{ text: '未处理的需求', sources: [4] }]
    })
  );
  await vi.waitFor(async () => expect((await w.get()).json().meeting.analysis).toBe('failed'));
  expect((await w.get()).json().meeting.processedThrough).toBe(0);
  await w.post({ action: 'analyze', modelId: 'test-model' });
  await vi.waitFor(() => expect(w.generate).toHaveBeenCalledTimes(2));
  w.answer(digest('第一批重点'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.processedThrough).toBe(3));
  expect((await w.get()).json().meeting.finalized).toBe(false);
  await w.post({ action: 'analyze', modelId: 'test-model' });
  await vi.waitFor(() => expect(w.generate).toHaveBeenCalledTimes(3));
  const final = w.generate.mock.calls[2]![2];
  expect(final).toContain('会议录音已停止');
  expect(final).toContain('4'.repeat(20000));
  expect(final).not.toContain('1'.repeat(20000));
  expect(final).toContain('第一批重点');
  w.answer(
    JSON.stringify({
      notes: [],
      overview: [],
      decisions: [],
      actions: [],
      questions: [],
      requirements: [{ text: '可追溯需求', sources: [4] }],
      issues: [],
      risks: []
    })
  );
  await vi.waitFor(async () => expect((await w.get()).json().meeting.finalized).toBe(true));
  const value = (await w.get()).json().meeting;
  expect(value.sources).toHaveLength(4);
  expect(value.processedThrough).toBe(4);
  expect(value.digest.requirements[0].sources).toEqual([4]);
  expect(value.feedback.at(-1).points[0].text).toBe('可追溯需求');
});
it('explicit refresh rechecks original evidence while automatic checks remain idempotent', async () => {
  const w = await world();
  await w.post({ action: 'start' });
  await w.post({ action: 'append', position: 1, elapsedMs: 1000, text: '需要重新核对的原文' });
  await w.post({ action: 'state', status: 'ended', durationMs: 1000 });
  await w.post({ action: 'analyze', modelId: 'test-model' });
  await vi.waitFor(() => expect(w.generate).toHaveBeenCalledTimes(1));
  w.answer(digest('第一版'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.finalized).toBe(true));
  await w.post({ action: 'analyze', modelId: 'test-model' });
  expect(w.generate).toHaveBeenCalledTimes(1);
  await w.post({ action: 'analyze', modelId: 'test-model', refresh: true });
  await vi.waitFor(() => expect(w.generate).toHaveBeenCalledTimes(2));
  expect(w.generate.mock.calls[1]![2]).toContain('需要重新核对的原文');
  expect(w.generate.mock.calls[1]![2]).not.toContain('第一版');
  // Keep the last successful revision while the refreshed output is invalid.
  w.answer('invalid JSON');
  await vi.waitFor(async () => expect((await w.get()).json().meeting.analysis).toBe('failed'));
  expect((await w.get()).json().meeting.digest.notes[0].text).toBe('第一版');
});
it('durably binds transcript to the same session, rejects conflicts and protects membership/origin', async () => {
  const w = await world();
  expect((await w.post({ action: 'start' }, false)).statusCode).toBe(403);
  const started = await w.post({ action: 'start' });
  expect(started.statusCode, started.body).toBe(200);
  expect(started.json().meeting.sessionId).toBe(w.sessionId);
  expect(started.json().meeting.id).toMatch(/^[\da-f-]{14}7[\da-f-]{21}$/);
  const source = { action: 'append', position: 1, elapsedMs: 1000, text: '确定先做隔离验收。' };
  expect((await w.post({ ...source, captureId: newEntityId() })).statusCode).toBe(409);
  expect((await w.post(source)).statusCode).toBe(200);
  expect((await w.get()).json().meeting.sources[0].captureId).toBe(
    started.json().meeting.captureId
  );
  expect((await w.post({ ...source, captureId: newEntityId() })).statusCode).toBe(409);
  expect((await w.post(source)).json().meeting.sources).toHaveLength(1);
  expect((await w.post({ ...source, text: '覆盖' })).statusCode).toBe(409);
  expect((await w.post({ ...source, position: 3 })).statusCode).toBe(409);
  expect((await w.context())[0]).toContain('确定先做隔离验收');
  await w.restart();
  expect((await w.get()).json().meeting).toMatchObject({
    status: 'interrupted',
    sources: [{ text: source.text }]
  });
  const accountId = w.actor.accountId;
  w.actor.accountId = newEntityId();
  expect((await w.get()).statusCode).toBe(403);
  expect((await w.post({ action: 'start' })).statusCode).toBe(403);
  w.actor.accountId = accountId;
  w.role('viewer');
  expect((await w.post({ action: 'start' })).statusCode).toBe(403);
  w.role('');
  expect((await w.get()).statusCode).toBe(403);
  w.role('owner');
  w.lifecycle('tombstoned');
  expect((await w.get()).statusCode).toBe(404);
});
it('keeps appending during slow analysis and proactively publishes only changed summaries', async () => {
  const w = await world();
  await w.post({ action: 'start' });
  await w.post({ action: 'append', position: 1, elapsedMs: 1000, text: '先验收' });
  expect((await w.post({ action: 'analyze', modelId: 'test-model' })).json().meeting.analysis).toBe(
    'running'
  );
  await w.post({ action: 'analyze', modelId: 'test-model' });
  expect(w.generate).toHaveBeenCalledTimes(1);
  expect(
    (await w.post({ action: 'append', position: 2, elapsedMs: 2000, text: '停止尾句' })).statusCode
  ).toBe(200);
  await w.post({ action: 'state', status: 'ended', durationMs: 2100 });
  w.answer(digest('先完成验收'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.analysis).toBe('idle'));
  let record = (await w.get()).json().meeting;
  expect(record).toMatchObject({ processedThrough: 1, finalized: false });
  expect(record.sources).toHaveLength(2);
  expect(record.feedback).toHaveLength(1);
  await w.post({ action: 'analyze', modelId: 'test-model' });
  w.answer(digest('先完成验收'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.finalized).toBe(true));
  record = (await w.get()).json().meeting;
  expect(record.feedback).toHaveLength(2);
  expect(record.feedback[1].final).toBe(true);
  expect(await w.calls()).toHaveLength(2);
  expect((await w.calls()).every((call) => call['status'] === 'succeeded')).toBe(true);
  await w.restart();
  expect((await w.get()).json().meeting.feedback).toEqual(record.feedback);
});

it('keeps transcript when a model cites nonexistent sources and allows an explicit retry', async () => {
  const w = await world();
  await w.post({ action: 'start' });
  await w.post({ action: 'append', position: 1, elapsedMs: 1000, text: '原文必须保留' });
  await w.post({ action: 'analyze', modelId: 'test-model' });
  w.answer(digest('错误引用').replace('[1]', '[99]'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.analysis).toBe('failed'));
  expect((await w.get()).json().meeting.sources[0].text).toBe('原文必须保留');
  expect((await w.get()).json().meeting.feedback).toHaveLength(0);
  await w.post({ action: 'analyze', modelId: 'test-model' });
  w.answer(digest('正确引用'));
  await vi.waitFor(async () => expect((await w.get()).json().meeting.revision).toBe(1));
});

it('unloads the Cordis owner, cancels analysis, rejects routes and retains durable records for reactivation', async () => {
  const w = await world();
  await w.post({ action: 'start' });
  await w.post({ action: 'append', position: 1, elapsedMs: 500, text: '插件停用后仍应保留' });
  await w.post({ action: 'analyze', modelId: 'test-model' });
  await w.unload();
  expect((await w.get()).statusCode).toBe(503);
  expect((await w.post({ action: 'start' })).statusCode).toBe(503);
  expect(await w.context()).toEqual([]);
  expect((await w.calls())[0]?.status).toBe('failed');
  await w.restart();
  expect((await w.get()).json().meeting.sources[0].text).toBe('插件停用后仍应保留');
  expect((await w.get()).json().meeting.status).toBe('interrupted');
});
