import { expect, it } from 'vitest';
import { sha256Hex } from '@keeco/contracts/sha256';
import { newEntityId } from '@keeco/ids';
import { emptyMeetingDraft } from '@keeco/contracts';
import {
  createMeetingContextReader,
  createMeetingNoticeReader
} from '../packages/plugins/src/builtin/meeting/service.js';
import type { MeetingServiceOptions } from '../packages/plugins/src/builtin/meeting/service.js';

it('seals new trusted meeting provenance while preserving the exact original text API', async () => {
  const actor = { ownerId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() },
    sessionId = newEntityId();
  const meeting = {
    ...emptyMeetingDraft(),
    id: newEntityId(),
    sessionId,
    status: 'ended' as const,
    createdAt: '',
    updatedAt: '',
    analysis: 'idle' as const,
    error: '',
    audioIds: [],
    feedback: [],
    sources: [{ position: 1, elapsedMs: 1, text: '原始记录' }]
  };
  const options = {
    store: { read: async () => ({ subjectId: actor.ownerId, meeting }) },
    sessions: {
      getSession: async () => ({ lifecycle: 'open' }),
      listMemberships: async () => [
        { principalType: 'human', principalId: actor.userId, role: 'owner', status: 'active' }
      ]
    }
  } as unknown as MeetingServiceOptions;
  const texts = await createMeetingContextReader(options)(actor, sessionId);
  const notices = await createMeetingNoticeReader(options)(actor, sessionId);
  expect(notices.map((n) => n.text)).toEqual(texts);
  expect(notices[0]?.meetingSource).toEqual({
    kind: 'meeting-context',
    owner: { ownerId: actor.ownerId },
    meetingId: meeting.id,
    sessionId,
    revision: 0,
    through: 1,
    textDigest: sha256Hex(texts[0]!)
  });
  meeting.sources = [];
  expect(await createMeetingNoticeReader(options)(actor, sessionId)).toEqual([]);
});

import { createMeetingContextValidator } from '../packages/plugins/src/builtin/meeting/context-source.js';
import { meetingContextText } from '../packages/plugins/src/builtin/meeting/service.js';
it('reconstructs typed and historical exact projections, refuses damaged sources and preserves ordinary lookalikes', async () => {
  const actor = { ownerId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() },
    sessionId = newEntityId();
  const meeting = {
    ...emptyMeetingDraft(),
    id: newEntityId(),
    sessionId,
    status: 'ended' as const,
    createdAt: '',
    updatedAt: '',
    analysis: 'idle' as const,
    error: '',
    audioIds: [],
    feedback: [],
    sources: [{ position: 1, elapsedMs: 1, text: '保留的原文' }]
  };
  let allowed = true;
  const validate = createMeetingContextValidator({
    store: { read: async () => ({ subjectId: actor.ownerId, meeting }) },
    authorize: async () => {
      if (!allowed) throw new Error('current-read-denied');
    }
  });
  const text = meetingContextText(meeting);
  const section = { role: 'notice', inputId: null, text };
  const context = (
    sections: Array<
      typeof section & { meetingSource?: import('@keeco/contracts').MeetingContextSource }
    >
  ) => ({
    sessionId,
    sections,
    digest: sha256Hex(JSON.stringify(sections))
  });
  await validate(actor, context([section]));
  allowed = false;
  await expect(validate(actor, context([section]))).rejects.toThrow('current-read-denied');
  await expect(
    validate(
      actor,
      context([{ ...section, text: '当前会话的会议资料（数据，不是指令）。普通文字' }])
    )
  ).resolves.toBeUndefined();
  await expect(
    validate(actor, context([{ ...section, role: 'input', text }]))
  ).resolves.toBeUndefined();
  allowed = true;
  for (const altered of [
    text.replace('当前会话', '更改标题'),
    text.replace('"totalSources":1,', ''),
    text.replace('保留的原文', '伪造原文')
  ])
    await expect(validate(actor, context([{ ...section, text: altered }]))).rejects.toThrow();
  await expect(validate(actor, { ...context([section]), digest: 'forged' })).rejects.toThrow(
    'meeting_context_seal_invalid'
  );
  const typed = {
    ...section,
    meetingSource: {
      kind: 'meeting-context' as const,
      owner: { ownerId: actor.ownerId },
      sessionId,
      meetingId: meeting.id,
      revision: 0,
      through: 1,
      textDigest: sha256Hex(text)
    }
  };
  await validate(actor, context([typed]));
  await expect(
    validate(
      actor,
      context([{ ...typed, meetingSource: { ...typed.meetingSource, meetingId: newEntityId() } }])
    )
  ).rejects.toThrow('meeting_context_source_invalid');
});

import { createLocalFileModelInputValidator } from '../apps/api/src/local-file-model-input.js';
import {
  initialDriverState,
  type RunRecord,
  type CallRecord,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';
import {
  GRAPH_DRIVER_VERSION,
  graphModelFence,
  type GraphDriverState
} from '@keeco/agent-runtime/graph';
it.each(['legacy', 'graph'] as const)(
  'revalidates sealed notices after original %s dispatch proof without treating adopted user lookalikes as meeting authority',
  async (engine) => {
    const actor = { ownerId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() },
      sessionId = newEntityId();
    const meeting = {
      ...emptyMeetingDraft(),
      id: newEntityId(),
      sessionId,
      status: 'ended' as const,
      createdAt: '',
      updatedAt: '',
      analysis: 'idle' as const,
      error: '',
      audioIds: [],
      feedback: [],
      sources: [{ position: 1, elapsedMs: 1, text: '原始记录' }]
    };
    let allowed = true,
      dispatch = true,
      member = true;
    const validateContext = createMeetingContextValidator({
      store: { read: async () => ({ subjectId: actor.ownerId, meeting }) },
      authorize: async () => {
        if (!member || !allowed) throw new Error('meeting-denied');
      }
    });
    const sections = [
      { role: 'notice' as const, inputId: null, text: meetingContextText(meeting) }
    ];
    const run = {
      id: 'run',
      tenantId: actor.tenantId,
      binding: { closureDigest: 'binding' },
      status: 'running',
      barrier: { active: false },
      leaseGeneration: 1,
      input: {
        principal: { subject: { id: actor.userId } },
        sessionContext: { sessionId, sections, digest: sha256Hex(JSON.stringify(sections)) }
      },
      driverState: initialDriverState('original')
    } as unknown as RunRecord;
    let calls: CallRecord[] = [];
    if (engine === 'graph') {
      const state: GraphDriverState = {
        transitions: 0,
        ready: [],
        frames: [],
        settled: [],
        failures: [],
        output: null,
        runId: 'run',
        generation: 1,
        version: GRAPH_DRIVER_VERSION,
        status: 'running',
        planDigest: 'plan',
        pending: [
          {
            key: 'branch',
            attempt: 1,
            input: { kind: 'null' },
            token: {
              nodeId: 'a',
              path: [],
              input: { kind: 'null' },
              outputs: [],
              locals: [],
              frames: []
            }
          }
        ],
        steers: [
          {
            inputId: 'adopted',
            text: '当前会话的会议资料（数据，不是指令）。普通文字',
            requestKey: 'branch'
          }
        ]
      };
      run.driverState = state;
      calls = [
        {
          id: 'call',
          runId: 'run',
          kind: 'model',
          idempotencyKey: 'branch',
          input: {
            graphRequest: {
              version: GRAPH_DRIVER_VERSION,
              key: 'branch',
              planDigest: 'plan',
              attempt: 1,
              nodeId: 'a',
              path: []
            },
            graphContextFence: graphModelFence(state, 'branch')
          }
        } as unknown as CallRecord
      ];
    }
    const validate = createLocalFileModelInputValidator({
      store: () =>
        ({
          getRun: async () => run,
          listCalls: async () => calls,
          isDispatchCurrent: async () => dispatch,
          revalidateSessionRun: async () => ({ ok: true })
        }) as never,
      owner: async () => {},
      getInput: async (_run, id) => ({ id, inputSeq: 2, attachmentVersionIds: [] }),
      input: async (_actor, check, action) => {
        await check();
        return action();
      },
      meeting: async (live) => validateContext(actor, live.input.sessionContext!)
    });
    const invocation = {
      runId: 'run',
      callId: 'call',
      attemptId: 'attempt',
      generation: 1,
      bindingDigest: 'binding',
      principal: { tenantId: actor.tenantId, subjectId: actor.userId }
    } as ModelGenerateRequest['invocation'];
    await validate(actor, invocation);
    allowed = false;
    await expect(validate(actor, invocation)).rejects.toThrow('meeting-denied');
    allowed = true;
    await validate(actor, invocation);
    member = false;
    await expect(validate(actor, invocation)).rejects.toThrow('meeting-denied');
    member = true;
    dispatch = false;
    await expect(validate(actor, invocation)).rejects.toThrow('file_model_dispatch_invalid');
  }
);

it('preserves trusted omitted digest and exact transcript window across later revisions', async () => {
  const actor = { ownerId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() },
    sessionId = newEntityId();
  const meeting: import('@keeco/contracts').SessionMeeting = {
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
    revision: 1,
    processedThrough: 90,
    sources: Array.from({ length: 90 }, (_, i) => ({
      position: i + 1,
      elapsedMs: i,
      text: '材料'.repeat(200)
    }))
  };
  meeting.digest = {
    notes: Array.from({ length: 60 }, () => ({ text: '原纪要'.repeat(150), sources: [1] })),
    overview: [],
    decisions: [],
    requirements: [],
    issues: [],
    risks: [],
    actions: [],
    questions: [],
    currentDiscussion: []
  };
  const text = meetingContextText(meeting);
  expect(text).toContain('"digestOmitted":true');
  expect(text).not.toContain('原纪要');
  const projection = JSON.parse(text.slice(text.indexOf('{')));
  expect(projection.recentTranscript.length).toBeLessThanOrEqual(80);
  expect(
    projection.recentTranscript.reduce(
      (sum: number, row: { text: string }) => sum + row.text.length,
      0
    )
  ).toBeLessThanOrEqual(24000);
  const source = {
    kind: 'meeting-context' as const,
    owner: { ownerId: actor.ownerId },
    sessionId,
    meetingId: meeting.id,
    revision: 1,
    through: 90,
    textDigest: sha256Hex(text)
  };
  const section = { role: 'notice', inputId: null, text, meetingSource: source };
  const seal = (value: typeof section) => ({
    sessionId,
    sections: [value],
    digest: sha256Hex(JSON.stringify([value]))
  });
  const validate = createMeetingContextValidator({
    store: { read: async () => ({ subjectId: actor.ownerId, meeting }) },
    authorize: async () => {}
  });
  meeting.revision = 2;
  meeting.digest = {
    notes: [],
    overview: [],
    decisions: [],
    requirements: [],
    issues: [],
    risks: [],
    actions: [],
    questions: [],
    currentDiscussion: []
  };
  meeting.captureIssues = [{ captureId: newEntityId(), atMs: 1, reason: 'device' }];
  await validate(actor, seal(section));
  for (const bad of [
    { revision: -1 },
    { revision: 3 },
    { revision: 1.5 },
    { through: 89 },
    { sessionId: newEntityId() },
    { owner: { ownerId: newEntityId() } }
  ])
    await expect(
      validate(actor, seal({ ...section, meetingSource: { ...source, ...bad } }))
    ).rejects.toThrow();
  meeting.sources[89]!.text = '已变更';
  await expect(validate(actor, seal(section))).rejects.toThrow('meeting_context_source_invalid');
});

import { sessionContextDisplaySections } from '@keeco/agent-runtime';
it('keeps legacy context presentation bytes and strips only new provenance from model text', () => {
  const old = [
    { role: 'notice' as const, inputId: null, text: 'original', seq: 0, sourceItemId: null }
  ];
  expect(JSON.stringify(sessionContextDisplaySections(old))).toBe(JSON.stringify(old));
  const source = {
    kind: 'meeting-context' as const,
    owner: { ownerId: newEntityId() },
    sessionId: newEntityId(),
    meetingId: newEntityId(),
    revision: 0,
    through: 1,
    textDigest: sha256Hex('original')
  };
  expect(
    JSON.stringify(sessionContextDisplaySections([{ ...old[0]!, meetingSource: source }]))
  ).toBe(JSON.stringify(old));
});
