import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MeetingControls } from './UnifiedMeeting';
import type { UnifiedMeeting } from './useUnifiedMeeting';

function meeting(overrides: Partial<UnifiedMeeting> = {}): UnifiedMeeting {
  return {
    open: true,
    record: null,
    recording: false,
    busy: false,
    elapsed: 0,
    transcriptionModel: '',
    speechModels: [
      { modelId: 'speech-one', name: '实时语音识别', source: '团队语音服务' },
      { modelId: 'speech-two', name: '快速转写', source: '个人模型' }
    ],
    speechModelsError: '',
    error: '',
    setTranscriptionModel: vi.fn(),
    refreshSpeechModels: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    setOpen: vi.fn(),
    ...overrides
  } as unknown as UnifiedMeeting;
}

it('searches transcription models by source and selects with the keyboard', async () => {
  const m = meeting();
  render(<MeetingControls meeting={m} />);
  const input = await screen.findByRole('combobox', { name: '转写模型' });
  fireEvent.mouseDown(input);
  fireEvent.change(input, { target: { value: '团队' } });
  await screen.findByText('团队语音服务');
  expect(screen.queryByText('快速转写')).toBeNull();
  fireEvent.keyDown(input, { key: 'ArrowDown', keyCode: 40 });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  await waitFor(() =>
    expect(m.setTranscriptionModel).toHaveBeenCalledWith('speech-one', expect.anything())
  );
});

it('refreshes the catalog inside the picker and preserves an unavailable selection', async () => {
  const m = meeting({ transcriptionModel: 'unavailable' });
  render(<MeetingControls meeting={m} />);
  expect(await screen.findByText('所选模型暂不可用')).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '转写模型' }));
  fireEvent.click(await screen.findByRole('button', { name: '刷新转写模型' }));
  expect(m.refreshSpeechModels).toHaveBeenCalledOnce();
  expect(m.setTranscriptionModel).not.toHaveBeenCalled();
});

it('locks model changes while recording and keeps pause available', async () => {
  const m = meeting({ recording: true });
  render(<MeetingControls meeting={m} />);
  expect(
    ((await screen.findByRole('combobox', { name: '转写模型' })) as HTMLInputElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '暂停' }));
  expect(m.stop).toHaveBeenCalledWith('paused');
});

it('offers an in-session repair for missing speech configuration and a distinct start retry', async () => {
  const configure = vi.fn();
  const m = meeting({ speechConfiguration: 'browser', startError: '连接失败' });
  render(<MeetingControls meeting={m} onConfigureSpeech={configure} />);
  await screen.findByText('会议转写需要流式语音服务');
  fireEvent.click(screen.getByRole('button', { name: '配置语音' }));
  expect(configure).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '重试录音' }));
  expect(m.start).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '重试保存' })).toBeNull();
});

it('keeps the configuration action disabled during capture and does not require personal credentials for a catalog model', async () => {
  const configure = vi.fn();
  const m = meeting({
    recording: true,
    speechConfiguration: 'missing',
    transcriptionModel: 'speech-one'
  });
  render(<MeetingControls meeting={m} onConfigureSpeech={configure} />);
  const button = await screen.findByRole('button', { name: '会议语音设置' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('尚未配置个人语音服务')).toBeNull();
});
