import { expect, it } from 'vitest';
import {
  emptyMeetingDraft,
  meetingAnalysisBatch,
  meetingAnalysisPrompt,
  parseMeetingDigest
} from '@keeco/contracts';

const old = { notes: [], overview: [], decisions: [], actions: [], questions: [] };
it('reads historical digests and requires valid evidence for every new meeting element', () => {
  expect(parseMeetingDigest(JSON.stringify(old), 2)).toEqual(old);
  for (const kind of ['overview', 'requirements', 'issues', 'risks', 'currentDiscussion']) {
    const content = { ...old, [kind]: [{ text: '具体事项', topic: '播放器', sources: [2] }] };
    expect(parseMeetingDigest(JSON.stringify(content), 2)).toEqual(content);
    expect(() => parseMeetingDigest(JSON.stringify(content), 1)).toThrow('不存在');
    expect(() =>
      parseMeetingDigest(JSON.stringify({ ...old, [kind]: [{ text: '无依据', sources: [] }] }), 2)
    ).toThrow();
  }
});

it('bounds backlog without losing sources or marking an unfinished meeting final', () => {
  const draft = {
    ...emptyMeetingDraft(),
    sources: Array.from({ length: 5 }, (_, i) => ({
      position: i + 1,
      elapsedMs: i * 1000,
      text: String(i).repeat(20000)
    }))
  };
  const batch = meetingAnalysisBatch(draft, true);
  expect(batch.through).toBe(3);
  expect(batch.final).toBe(false);
  expect(batch.draft.sources.map((s) => s.position)).toEqual([1, 2, 3]);
  expect(meetingAnalysisPrompt(batch.draft, batch.final)).not.toContain('会议录音已停止');
  const next = meetingAnalysisBatch({ ...draft, processedThrough: batch.through }, true);
  expect(next.through).toBe(5);
  expect(next.final).toBe(true);
  expect(next.draft.sources.map((s) => s.position)).toEqual([4, 5]);
  expect(draft.sources).toHaveLength(5);
});

it('can finalize an already summarized draft without replaying raw text', () => {
  const batch = meetingAnalysisBatch(
    {
      ...emptyMeetingDraft(),
      sources: [{ position: 1, elapsedMs: 10, text: '原文' }],
      processedThrough: 1,
      digest: old
    },
    true
  );
  expect(batch.through).toBe(1);
  expect(batch.final).toBe(true);
  expect(batch.draft.sources).toEqual([]);
  expect(meetingAnalysisPrompt(batch.draft, true)).toContain('会议录音已停止');
});
