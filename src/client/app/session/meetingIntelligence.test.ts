import { beforeEach, expect, it, vi } from 'vitest';
import { MeetingIntelligenceController } from './meetingIntelligenceController';
import {
  emptyMeetingDraft,
  loadMeetingDraft,
  meetingAnalysisPrompt,
  meetingMarkdown,
  parseMeetingDigest,
  meetingResultFromItems
} from './meetingIntelligence';
import type { SessionSubmissionAccepted, SessionItemView } from './types';

const receipt = {
  sessionId: 'server-session',
  inputId: 'server-input',
  inputSeq: 1,
  eventCursor: '1',
  status: 'accepted',
  disposition: 'scheduled',
  commandReceiptId: 'server-receipt'
} as SessionSubmissionAccepted;
const digest = (position: number) =>
  JSON.stringify({
    notes: [{ text: '明确讨论重点', sources: [position] }],
    overview: [],
    decisions: [],
    actions: [{ text: '提交方案', owner: '待确认', due: '待确认', sources: [position] }],
    questions: []
  });
beforeEach(() => {
  localStorage.clear();
});
it('rejects malformed persisted digests instead of rendering invalid fields', () => {
  localStorage.setItem(
    'keeco.meeting.live.account.new',
    JSON.stringify({
      ...emptyMeetingDraft(),
      sources: [{ position: 1, elapsedMs: 1, text: '原文' }],
      processedThrough: 1,
      digest: { notes: 'invalid' }
    })
  );
  expect(loadMeetingDraft('account', 'new')).toEqual(emptyMeetingDraft());
});
it('keeps the continuation offset beyond delayed stop results and reloads it', () => {
  const { owner } = setup();
  owner.add('停止后的识别尾句', 22000);
  owner.duration(20000);
  expect(loadMeetingDraft('account', 'new').durationMs).toBe(22000);
  owner.dispose();
});
it('waits for the durable terminal notice and consumes only the matching final model message', () => {
  const message = {
    kind: 'agent_message',
    payload: { runId: 'r1', callId: 'c1', text: digest(1), status: 'succeeded' }
  } as SessionItemView;
  const terminal = {
    kind: 'notice',
    payload: { lastEventType: 'run.settled', runId: 'r1', sourceInputSeq: 1, status: 'succeeded' }
  } as SessionItemView;
  expect(meetingResultFromItems([message], receipt)).toBeNull();
  expect(meetingResultFromItems([message, terminal], receipt)).toBe(digest(1));
  expect(meetingResultFromItems([message, terminal], { ...receipt, inputSeq: 2 })).toBeNull();
  const nextTerminal = {
    ...terminal,
    payload: { ...(terminal.payload as Record<string, unknown>), answeringInputSeq: 2 }
  } as SessionItemView;
  expect(meetingResultFromItems([message, nextTerminal], receipt)).toBeNull();
  expect(meetingResultFromItems([message, nextTerminal], { ...receipt, inputSeq: 2 })).toBe(
    digest(1)
  );
  expect(
    meetingResultFromItems(
      [
        message,
        {
          ...terminal,
          payload: { ...(terminal.payload as Record<string, unknown>), runRole: 'child' }
        } as SessionItemView
      ],
      receipt
    )
  ).toBeNull();
});
function setup() {
  const ports = {
    submit: vi.fn().mockResolvedValue(receipt),
    read: vi.fn().mockResolvedValue(digest(1)),
    wait: vi.fn().mockResolvedValue(undefined)
  };
  const owner = new MeetingIntelligenceController(
    'account',
    'new',
    () => 'chosen-model',
    vi.fn(),
    ports
  );
  return { owner, ports };
}

it('rejects unknown citations and does not accept empty uncited conclusions', () => {
  expect(() => parseMeetingDigest(digest(2), 1)).toThrow('不存在');
  expect(() => parseMeetingDigest(digest(1).replace('[1]', '[]'), 1)).toThrow();
});
it('sends only new transcript and prior digest, keeping source positions', () => {
  const draft = {
    ...emptyMeetingDraft(),
    sources: [
      { position: 1, elapsedMs: 1000, text: '旧内容' },
      { position: 2, elapsedMs: 2000, text: '新内容' }
    ],
    processedThrough: 1,
    digest: parseMeetingDigest(digest(1), 1)
  };
  const prompt = meetingAnalysisPrompt(draft, false);
  expect(prompt).not.toContain('旧内容');
  expect(prompt).toContain('新内容');
  expect(prompt).toContain('明确讨论重点');
});
it('coalesces updates without losing transcript arriving during inference', async () => {
  const { owner, ports } = setup();
  let resolve!: (value: string) => void;
  ports.read.mockImplementationOnce(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      })
  );
  owner.add('第一句', 1000);
  const first = owner.refresh();
  await vi.waitFor(() => expect(ports.read).toHaveBeenCalledOnce());
  owner.add('第二句', 2000);
  const coalesced = owner.refresh();
  resolve(digest(1));
  await first;
  await coalesced;
  expect(ports.submit).toHaveBeenCalledOnce();
  expect(owner.snapshot.draft.processedThrough).toBe(1);
  ports.read.mockResolvedValue(digest(2));
  await owner.refresh(true);
  expect(owner.snapshot.draft.processedThrough).toBe(2);
  expect(owner.snapshot.draft.finalized).toBe(true);
  expect(owner.snapshot.draft.revision).toBe(2);
  expect(ports.submit.mock.calls[1]![2].text).toContain('第二句');
  expect(meetingMarkdown(owner.snapshot.draft)).toContain('负责人：待确认');
  expect(loadMeetingDraft('account', 'new').digest).toEqual(owner.snapshot.draft.digest);
  expect(loadMeetingDraft('someone-else', 'new').sources).toEqual([]);
  owner.dispose();
});
it('retries reading an accepted job after a network failure without another model submission', async () => {
  const { owner, ports } = setup();
  owner.add('第一句', 1000);
  ports.read.mockRejectedValueOnce(new Error('network offline'));
  await owner.refresh();
  expect(owner.snapshot.draft.job?.receipt).toEqual(receipt);
  owner.dispose();
  const resumed = new MeetingIntelligenceController(
    'account',
    'new',
    () => 'chosen-model',
    vi.fn(),
    ports
  );
  await resumed.refresh();
  expect(ports.submit).toHaveBeenCalledOnce();
  expect(resumed.snapshot.draft.digest?.notes[0]?.text).toBe('明确讨论重点');
  resumed.dispose();
});
it('preserves prior notes on invalid output and pauses automatic retries', async () => {
  const { owner, ports } = setup();
  owner.add('第一句', 1000);
  await owner.refresh();
  owner.add('第二句', 2000);
  ports.read.mockResolvedValue('invalid JSON');
  await owner.refresh();
  owner.tick();
  expect(owner.snapshot.error).toContain('保留上一版');
  expect(owner.snapshot.draft.processedThrough).toBe(1);
  expect(owner.snapshot.draft.job).toBeUndefined();
  expect(ports.submit).toHaveBeenCalledTimes(2);
  owner.dispose();
});
it('finalizes the tail after an in-flight rolling update', async () => {
  const { owner, ports } = setup();
  let resolve!: (value: string) => void;
  ports.read.mockImplementationOnce(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      })
  );
  owner.add('第一句', 1000);
  const first = owner.refresh();
  await vi.waitFor(() => expect(ports.read).toHaveBeenCalledOnce());
  owner.add('尾句', 2000);
  const final = owner.refresh(true);
  ports.read.mockResolvedValue(digest(2));
  resolve(digest(1));
  await first;
  await final;
  expect(owner.snapshot.draft.finalized).toBe(true);
  expect(ports.submit).toHaveBeenCalledTimes(2);
  owner.dispose();
});
