import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { emptyMeetingDraft } from '@keeco/contracts';
import { MeetingRecordPane } from './UnifiedMeeting';
import type { UnifiedMeeting } from './useUnifiedMeeting';
import { meetingMarkdown } from '../../../../packages/plugins/src/builtin/meeting/client/markdown';
import { nearbyMeetingAudio } from '../../../../packages/plugins/src/builtin/meeting/client/audioEvidence';

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});

function meeting(): UnifiedMeeting {
  return {
    elapsed: 5000,
    interim: '',
    model: { current: 'model' },
    analyze: vi.fn(),
    setOpen: vi.fn(),
    record: {
      ...emptyMeetingDraft(),
      id: 'meeting',
      sessionId: 'session',
      status: 'ended',
      createdAt: '2026-10-22T00:00:00Z',
      updatedAt: '2026-10-22T00:00:05Z',
      analysis: 'idle',
      error: '',
      audioIds: [],
      feedback: [],
      processedThrough: 2,
      revision: 1,
      sources: [
        { position: 1, elapsedMs: 1000, text: '需要离线回放。配置失败的原因还不知道。' },
        { position: 2, elapsedMs: 5000, text: '小林先调查配置失败，下次会前给结论。' }
      ],
      digest: {
        notes: [],
        overview: [],
        decisions: [],
        requirements: [{ text: '支持离线回放', sources: [1] }],
        issues: [{ text: '语音配置失败，原因待查', sources: [1] }],
        risks: [],
        actions: [{ text: '调查配置失败', owner: '小林', due: '下次会前', sources: [2] }],
        questions: [{ text: '离线支持哪些格式？', sources: [1] }]
      }
    }
  } as unknown as UnifiedMeeting;
}

it('separates meeting elements and keeps citation navigation usable after filtering', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  render(<MeetingRecordPane meeting={meeting()} embedded />);
  expect(await screen.findByRole('heading', { name: /^需求/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /^问题/ })).toBeTruthy();
  const actions = screen.getByRole('heading', { name: /^待办/ }).closest('section')!;
  expect(within(actions).getByText('调查配置失败')).toBeTruthy();
  expect(within(actions).queryByText('离线支持哪些格式？')).toBeNull();
  expect(screen.queryByRole('heading', { name: /风险/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '原始转写' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索会议原文' }), {
    target: { value: '不存在' }
  });
  expect(screen.getByText('0 / 2 段')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'AI 整理' }));
  fireEvent.click(screen.getByRole('button', { name: '定位转写 2' }));
  expect((screen.getByRole('textbox', { name: '搜索会议原文' }) as HTMLInputElement).value).toBe(
    ''
  );
  expect(
    screen.getByText('小林先调查配置失败，下次会前给结论。').closest('li')?.dataset.selected
  ).toBe('true');
});

it('exports classified evidence, unknowns and complete raw transcript even while analysis is behind', () => {
  const record = meeting().record!;
  const markdown = meetingMarkdown({ ...record, processedThrough: 1 });
  expect(markdown).toContain('已整理 1/2 段');
  expect(markdown).toContain('## 需求\n- 支持离线回放 [转写 1]');
  expect(markdown).toContain('## 问题\n- 语音配置失败，原因待查');
  expect(markdown).toContain('负责人：小林；期限：下次会前');
  expect(markdown).toContain('[2] 5s 小林先调查配置失败，下次会前给结论。');
});

it('keeps capture limitations visible and in exports even after all saved transcript is summarized', async () => {
  const m = meeting();
  m.record!.finalized = true;
  m.record!.captureIssues = [{ captureId: 'capture', atMs: 5000, reason: 'timeout' }];
  render(<MeetingRecordPane meeting={m} embedded />);
  expect(await screen.findByText('1 次采集中断 · 请核对缺失内容')).toBeTruthy();
  expect(screen.getByText(/语音收尾超时，末尾转写可能缺失/)).toBeTruthy();
  const markdown = meetingMarkdown(m.record!);
  expect(markdown).toContain('已整理全部保存的转写不代表会议信息完整');
  expect(markdown).toContain('5s：语音收尾超时');
});

it('locates saved nearby audio without claiming sentence alignment or starting playback', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const m = meeting();
  m.record!.audioIds = ['audio'];
  m.record!.audioSegments = [
    {
      attachmentId: 'audio',
      captureId: 'capture',
      sequence: 0,
      startMs: 0,
      endMs: 4000,
      complete: false
    }
  ];
  render(<MeetingRecordPane meeting={m} embedded />);
  fireEvent.click(await screen.findByRole('tab', { name: '原始转写' }));
  fireEvent.click(screen.getByRole('button', { name: '定位转写 2 附近录音' }));
  const player = screen.getByLabelText('会议录音回放 1');
  await waitFor(() => expect(document.activeElement).toBe(player));
  expect(player.closest('.sess-meeting-audio')?.getAttribute('data-selected')).toBe('true');
  expect(screen.getByText('附近录音 · 按转写接收时间定位，请播放核对')).toBeTruthy();
  expect(screen.getByText(/中断恢复，末尾可能缺失/)).toBeTruthy();
  expect(play).not.toHaveBeenCalled();
  play.mockRestore();
});

it('does not invent audio alignment for missing, legacy or distant audio', () => {
  const m = meeting().record!;
  m.audioIds = ['first', 'second', 'legacy'];
  m.audioSegments = [
    {
      attachmentId: 'first',
      captureId: 'a',
      sequence: 0,
      startMs: 0,
      endMs: 60_000,
      complete: true
    },
    {
      attachmentId: 'second',
      captureId: 'a',
      sequence: 1,
      startMs: 59_900,
      endMs: 120_000,
      complete: true
    },
    {
      attachmentId: 'not-saved',
      captureId: 'b',
      sequence: 0,
      startMs: 180_000,
      endMs: 240_000,
      complete: true
    }
  ];
  expect(nearbyMeetingAudio(m, { elapsedMs: 59_950 })?.attachmentId).toBe('second');
  expect(nearbyMeetingAudio(m, { elapsedMs: 125_000 })?.attachmentId).toBe('second');
  expect(nearbyMeetingAudio(m, { elapsedMs: 160_000 })).toBeUndefined();
  expect(nearbyMeetingAudio(m, { elapsedMs: 180_001 })).toBeUndefined();
  expect(nearbyMeetingAudio(m, { elapsedMs: -1 })).toBeUndefined();
  m.audioSegments![1]!.captureId = 'next-capture';
  expect(nearbyMeetingAudio(m, { elapsedMs: 60_000, captureId: 'a' })?.attachmentId).toBe('first');
  expect(
    nearbyMeetingAudio(m, { elapsedMs: 60_000, captureId: 'next-capture' })?.attachmentId
  ).toBe('second');
  expect(
    nearbyMeetingAudio({ ...m, audioSegments: undefined }, { elapsedMs: 5000 })
  ).toBeUndefined();
});

it('keeps a long meeting to one player, stops the previous segment, and preserves selection as recording grows', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const m = meeting();
  m.record!.audioIds = Array.from({ length: 120 }, (_, i) => `audio-${i}`);
  const { container, rerender } = render(<MeetingRecordPane meeting={m} embedded />);
  const first = await screen.findByLabelText('会议录音回放 1');
  expect(container.querySelectorAll('audio')).toHaveLength(1);
  expect((screen.getByRole('button', { name: '上一段录音' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  const paused = vi.spyOn(first as HTMLAudioElement, 'pause');
  fireEvent.click(screen.getByRole('button', { name: '下一段录音' }));
  expect(paused).toHaveBeenCalled();
  expect(screen.getByLabelText('会议录音回放 2')).toBeTruthy();
  expect(container.querySelectorAll('audio')).toHaveLength(1);
  m.record!.audioIds.push('new-audio');
  rerender(<MeetingRecordPane meeting={m} embedded />);
  expect(screen.getByLabelText('会议录音回放 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '上一段录音' }));
  expect(screen.getByLabelText('会议录音回放 1')).toBeTruthy();
  const selector = screen.getByRole('combobox', { name: '录音片段' });
  fireEvent.mouseDown(selector);
  fireEvent.change(selector, { target: { value: '片段 121' } });
  fireEvent.click(await screen.findByText('片段 121 / 121'));
  expect(screen.getByLabelText('会议录音回放 121')).toBeTruthy();
  expect((screen.getByRole('button', { name: '下一段录音' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(play).not.toHaveBeenCalled();
});

it('clears old searches and audio selection when opening another meeting', async () => {
  const m = meeting();
  m.record!.audioIds = ['first', 'second'];
  const { rerender } = render(<MeetingRecordPane meeting={m} embedded />);
  fireEvent.click(await screen.findByRole('tab', { name: '原始转写' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索会议原文' }), {
    target: { value: '不存在' }
  });
  fireEvent.click(screen.getByRole('button', { name: '下一段录音' }));
  const next = meeting();
  next.record!.id = 'another-meeting';
  next.record!.audioIds = ['other-audio'];
  rerender(<MeetingRecordPane meeting={next} embedded />);
  expect(screen.getByRole('tab', { name: 'AI 整理' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('会议录音回放 1').getAttribute('src')).toContain('other-audio');
  fireEvent.click(screen.getByRole('tab', { name: '原始转写' }));
  expect((screen.getByRole('textbox', { name: '搜索会议原文' }) as HTMLInputElement).value).toBe(
    ''
  );
  expect(screen.getByText(next.record!.sources[0]!.text)).toBeTruthy();
});
