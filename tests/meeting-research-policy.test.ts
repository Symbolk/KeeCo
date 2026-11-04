import { expect, it } from 'vitest';
import { authorizeMeetingResearch } from '@keeco/agent-runtime';
import {
  emptyMeetingDraft,
  type SessionMeeting,
  type MeetingResearchBasis
} from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

it('fences source updates, revocation, identity changes and malformed authority in both adapter encodings', async () => {
  for (const encoded of [false, true]) {
    const accountId = newEntityId(),
      sessionId = newEntityId();
    let meeting: SessionMeeting = {
      ...emptyMeetingDraft(),
      id: newEntityId(),
      sessionId,
      status: 'ended',
      createdAt: '',
      updatedAt: '',
      analysis: 'idle',
      error: '',
      audioIds: [],
      feedback: [],
      sources: [{ position: 1, text: '尚无依据', elapsedMs: 0 }],
      finalized: true,
      revision: 1,
      processedThrough: 1,
      research: { enabled: true, epoch: 1 }
    };
    let basis: unknown = {
      accountId,
      meetingId: meeting.id,
      revision: 1,
      through: 1,
      epoch: 1
    } satisfies MeetingResearchBasis;
    let storedAccount = accountId;
    const query = async (sql: string) =>
      sql.includes('session_inputs')
        ? [
            {
              actor_type: 'service',
              actor_id: 'meeting-research',
              authority_ceiling: encoded
                ? JSON.stringify({ meetingResearch: basis })
                : { meetingResearch: basis }
            }
          ]
        : sql.includes('session_meeting_sources')
          ? [{ source_count: meeting.sources.length }]
          : [{ account_id: storedAccount, body: encoded ? JSON.stringify(meeting) : meeting }];
    const allowed = () => authorizeMeetingResearch(query, sessionId, 1, 'ask');
    expect(await allowed()).toBe(true);
    const original = structuredClone(meeting);
    for (const changed of [
      { ...original, status: 'recording' as const },
      { ...original, revision: 2 },
      { ...original, finalized: false },
      { ...original, research: { enabled: false, epoch: 2 } },
      { ...original, research: { enabled: true, epoch: 3 } },
      { ...original, sources: [...original.sources, { position: 2, text: '已解决', elapsedMs: 1 }] }
    ]) {
      meeting = changed;
      expect(await allowed()).toBe(false);
    }
    meeting = original;
    storedAccount = newEntityId();
    expect(await allowed()).toBe(false);
    storedAccount = accountId;
    expect(await authorizeMeetingResearch(query, sessionId, 1, 'execute')).toBe(false);
    basis = undefined;
    expect(await allowed()).toBe(false);
    basis = {};
    expect(await allowed()).toBe(false);
  }
});

it('does not require a meeting table for ordinary sessions', async () => {
  let calls = 0;
  expect(
    await authorizeMeetingResearch(
      async () => {
        calls++;
        if (calls > 1) throw Error('meeting table must not be read');
        return [{ actor_type: 'human', actor_id: newEntityId(), authority_ceiling: '{}' }];
      },
      newEntityId(),
      1,
      'execute'
    )
  ).toBe(true);
  expect(calls).toBe(1);
});
