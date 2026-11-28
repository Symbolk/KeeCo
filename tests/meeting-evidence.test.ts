import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { emptyMeetingDraft, type SessionMeeting } from '@keeco/contracts';
import {
  createMeetingContextReader,
  createMeetingEvidenceReader,
  meetingEvidenceQuery
} from '../packages/plugins/src/modules/meeting/service.js';
import type { MeetingStore } from '../packages/plugins/src/modules/meeting/store.js';
import type { SessionStore } from '@keeco/session';

function world() {
  const actor = { accountId: newEntityId(), tenantId: newEntityId(), userId: newEntityId() };
  const sessionId = newEntityId();
  const meeting: SessionMeeting = {
    ...emptyMeetingDraft(),
    id: newEntityId(),
    sessionId,
    status: 'paused',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    analysis: 'idle',
    error: '',
    audioIds: [],
    feedback: [],
    sources: Array.from({ length: 85 }, (_, i) => ({
      position: i + 1,
      elapsedMs: i * 1000,
      text: `原文 ${i + 1}`
    }))
  };
  let allowed = true;
  const options = {
    store: {
      read: async () => ({ subjectId: actor.accountId, meeting })
    } as unknown as MeetingStore,
    sessions: {
      getSession: async (_scope: unknown, id: string) =>
        id === sessionId ? { id, lifecycle: 'open' } : null,
      listMemberships: async () =>
        allowed
          ? [{ principalType: 'human', principalId: actor.userId, role: 'owner', status: 'active' }]
          : []
    } as unknown as SessionStore,
    validateActor: vi.fn(async () => {})
  };
  return {
    actor,
    sessionId,
    meeting,
    options,
    revoke: () => {
      allowed = false;
    }
  };
}

it('reads every immutable source with a fixed boundary even when recording appends more text', async () => {
  const w = world();
  const read = createMeetingEvidenceReader(w.options);
  const first = await read(w.actor, w.sessionId, {});
  expect(first.items).toHaveLength(40);
  expect(first.next).toEqual({ after: 40, through: 85, section: 'transcript' });
  w.meeting.sources.push({ position: 86, elapsedMs: 86000, text: '较晚追加' });
  const second = await read(w.actor, w.sessionId, first.next!);
  const third = await read(w.actor, w.sessionId, second.next!);
  expect(third.next).toBeNull();
  expect(third.newerSources).toBe(1);
  expect([...first.items, ...second.items, ...third.items]).toEqual(w.meeting.sources.slice(0, 85));
  await expect(read(w.actor, w.sessionId, { after: 87 })).rejects.toThrow('范围');
  await expect(read({ ...w.actor, accountId: newEntityId() }, w.sessionId, {})).rejects.toThrow(
    '无权访问'
  );
  w.revoke();
  await expect(read(w.actor, w.sessionId, first.next!)).rejects.toThrow('不允许');
  expect(() => meetingEvidenceQuery.parse({ sessionId: newEntityId() })).toThrow();
});

it('bounds long source pages, preserves exact text, and never truncates injected JSON mid-document', async () => {
  const w = world();
  w.meeting.sources.forEach((source) => {
    source.text = '\n"\\语音'.repeat(4000);
  });
  const read = createMeetingEvidenceReader(w.options);
  const first = await read(w.actor, w.sessionId, {});
  expect(first.items).toEqual([w.meeting.sources[0]]);
  const context = (await createMeetingContextReader(w.options)(w.actor, w.sessionId))[0]!;
  const data = JSON.parse(context.slice(context.indexOf('\n') + 1));
  expect(data.completeTranscript).toBe(false);
  expect(data.totalSources).toBe(85);
  expect(data.recentTranscript).toEqual([w.meeting.sources[84]]);
  expect(data.evidenceTool).toBe('meeting.transcript.read');
});

it('pins draft revisions and rechecks authorization after reading', async () => {
  const w = world();
  w.meeting.digest = {
    notes: [],
    overview: [],
    decisions: [],
    actions: [],
    questions: [],
    requirements: Array.from({ length: 30 }, () => ({ text: '需求'.repeat(2000), sources: [1] }))
  };
  w.meeting.revision = 2;
  const read = createMeetingEvidenceReader(w.options);
  const page = await read(w.actor, w.sessionId, { section: 'requirements' });
  expect(page.items).toHaveLength(6);
  expect(page.next).toMatchObject({ revision: 2 });
  w.meeting.revision++;
  await expect(read(w.actor, w.sessionId, page.next!)).rejects.toThrow('已更新');
  const context = (await createMeetingContextReader(w.options)(w.actor, w.sessionId))[0]!;
  expect(JSON.parse(context.slice(context.indexOf('\n') + 1)).digestOmitted).toBe(true);
  const originalRead = w.options.store.read;
  w.options.store.read = async (id) => {
    const row = await originalRead(id);
    w.revoke();
    return row;
  };
  await expect(read(w.actor, w.sessionId, {})).rejects.toThrow('不允许');
});
