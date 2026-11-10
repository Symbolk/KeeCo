import { expect, it } from 'vitest';
import { meetingActionChangeSchema, type MeetingDigest } from '@keeco/contracts';
import { validateMeetingActionChanges } from '../packages/plugins/src/builtin/meeting/action-changes.js';

const action = { text: '检查播放器', owner: '小林', due: '周五', sources: [1] };
const correction = { ...action, due: '下周一', sources: [1, 2] };
const review = { previousIndex: 0, nextIndex: 0, reason: '原文更正交付日期', sources: [2] };

it('preserves unchanged commitments through reordering and new actions', () => {
  const second = { text: '核对预算', owner: '小王', due: '下次会前', sources: [3] };
  expect(() => validateMeetingActionChanges([action], [second, action], [], 3)).not.toThrow();
  expect(() =>
    validateMeetingActionChanges(
      [{ ...action, sources: [2, 1] }],
      [{ ...action, sources: [1, 2] }],
      [],
      2
    )
  ).not.toThrow();
});

it('rejects silent omission even when an unrelated action cites the same transcript', () => {
  for (const next of [[], [{ ...action, text: '另一项任务' }], [correction]])
    expect(() => validateMeetingActionChanges([action], next, [], 2)).toThrow('已有待办 0');
});

it('requires one disposition for every changed commitment, including explicit withdrawal', () => {
  expect(() => validateMeetingActionChanges([action], [correction], [review], 2)).not.toThrow();
  expect(() =>
    validateMeetingActionChanges(
      [action],
      [],
      [{ ...review, nextIndex: null, reason: '后续发言明确取消此任务' }],
      2
    )
  ).not.toThrow();
  expect(() =>
    validateMeetingActionChanges(
      [action, { ...action, owner: '小王' }],
      [],
      [{ ...review, nextIndex: null }],
      2
    )
  ).toThrow('已有待办 1');
});

it('bounds indices and evidence to the current revisions and read transcript', () => {
  for (const change of [
    { ...review, previousIndex: 1 },
    { ...review, nextIndex: 1 }
  ])
    expect(() => validateMeetingActionChanges([action], [correction], [change], 2)).toThrow('位置');
  expect(() => validateMeetingActionChanges([action], [correction], [review, review], 2)).toThrow(
    '唯一'
  );
  expect(() => validateMeetingActionChanges([action], [correction], [review], 1)).toThrow(
    '尚未读取'
  );
  expect(() => validateMeetingActionChanges([action], [action], [review], 2)).toThrow('变更依据');
  for (const invalid of [
    { ...review, reason: ' ' },
    { ...review, sources: [] },
    { ...review, previousIndex: -1 }
  ])
    expect(meetingActionChangeSchema.safeParse(invalid).success).toBe(false);
});

it('allows explicitly reviewed merging without treating identical source positions as identities', () => {
  const prior: MeetingDigest['actions'] = [action, { ...action, text: '检查录音定位' }];
  const merged = { ...action, text: '检查播放器及录音定位', sources: [1, 2] };
  expect(() =>
    validateMeetingActionChanges(prior, [merged], [review, { ...review, previousIndex: 1 }], 2)
  ).not.toThrow();
});

it('consumes each retained position once, including positions claimed by an explicit correction', () => {
  expect(() => validateMeetingActionChanges([action, action], [action], [], 1)).toThrow(
    '已有待办 1'
  );
  expect(validateMeetingActionChanges([action, action], [action, action], [], 1)).toEqual([
    [0],
    [1]
  ]);
  expect(() =>
    validateMeetingActionChanges([action, correction], [correction], [review], 2)
  ).toThrow('已有待办 1');
  expect(
    validateMeetingActionChanges([action, correction], [correction, correction], [review], 2)
  ).toEqual([[0], [1]]);
});
