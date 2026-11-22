import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { SpeechComposerAction } from './SpeechComposerAction';

const capture = vi.hoisted(() => ({
  transcript: (_committed: string, _interim: string) => {},
  start: vi.fn(),
  stop: vi.fn(),
  mode: 'stream',
  status: 'idle',
  preference: vi.fn()
}));
vi.mock('@keeco/shared/host/useHostFeature', () => ({ useHostFeature: () => true }));
vi.mock('../../meeting/client/runtime', () => ({
  useMeetingUIBinding: () => ({ pluginKey: 'keeco.meeting' })
}));
vi.mock('./useStreamingSpeechInput', () => ({
  useStreamingSpeechInput: ({
    onTranscriptChange
  }: {
    onTranscriptChange: typeof capture.transcript;
  }) => {
    capture.transcript = onTranscriptChange;
    return {
      supported: true,
      status: capture.status,
      startListening: capture.start,
      toggleListening: capture.start,
      stopListening: capture.stop,
      clearError: vi.fn()
    };
  }
}));
vi.mock('@keeco/shared/pluginUI/speech', () => {
  const service = { fetchPreference: capture.preference, subscribePreference: () => () => {} };
  return { useSpeechServices: () => service };
});
beforeEach(() => {
  vi.clearAllMocks();
  capture.status = 'idle';
  capture.preference.mockResolvedValue({ mode: 'stream' });
  vi.stubGlobal('keecoHost', { version: 1 });
});
afterEach(() => vi.unstubAllGlobals());

function Draft() {
  const [value, setValue] = useState('原始草稿');
  return (
    <>
      <textarea aria-label="草稿" value={value} onChange={(e) => setValue(e.target.value)} />
      <button onClick={() => setValue('')}>发送草稿</button>
      <SpeechComposerAction
        scopeKey="draft"
        value={value}
        onValueChange={setValue}
        disabled={false}
        actions={[]}
      />
    </>
  );
}
async function start() {
  fireEvent.click(await screen.findByRole('button', { name: '语音输入' }));
  expect(capture.start).toHaveBeenCalledOnce();
}
it('does not overwrite typing with delayed transcription', async () => {
  render(<Draft />);
  await start();
  act(() => capture.transcript('转写', ''));
  expect((screen.getByLabelText('草稿') as HTMLTextAreaElement).value).toBe('原始草稿 转写');
  fireEvent.change(screen.getByLabelText('草稿'), { target: { value: '用户改过的草稿' } });
  act(() => capture.transcript('转写的迟到结果', ''));
  expect((screen.getByLabelText('草稿') as HTMLTextAreaElement).value).toBe('用户改过的草稿');
});
it('does not refill a sent draft or write after the slot unmounts', async () => {
  const view = render(<Draft />);
  await start();
  fireEvent.click(screen.getByRole('button', { name: '发送草稿' }));
  act(() => capture.transcript('迟到结果', ''));
  expect((screen.getByLabelText('草稿') as HTMLTextAreaElement).value).toBe('');
  view.unmount();
  act(() => capture.transcript('卸载之后', ''));
  expect(screen.queryByLabelText('草稿')).toBeNull();
});
it('does not change transport when settings change during capture', async () => {
  const view = render(<Draft />);
  await start();
  capture.status = 'listening';
  view.rerender(<Draft />);
  const reads = capture.preference.mock.calls.length;
  capture.preference.mockResolvedValue({ mode: 'browser' });
  view.rerender(<Draft />);
  expect(screen.getByRole('button', { name: '停止语音输入' })).toBeTruthy();
  expect(capture.preference).toHaveBeenCalledTimes(reads);
  fireEvent.click(screen.getByRole('button', { name: '停止语音输入' }));
  expect(capture.stop).toHaveBeenCalled();
});

it('exposes direct recording and dictation actions without a mode or settings menu', () => {
  const record = vi.fn();
  const configure = vi.fn();
  const props = {
    scopeKey: 'draft',
    value: '',
    onValueChange: vi.fn(),
    disabled: false,
    actions: [{ id: 'meeting', label: '录音', onExecute: record }],
    onConfigure: configure
  };
  const view = render(<SpeechComposerAction {...props} />);
  expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '录音' }));
  expect(record).toHaveBeenCalledOnce();
  expect(capture.start).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByText('语音与录制设置')).toBeNull();
  expect(configure).not.toHaveBeenCalled();
  capture.status = 'listening';
  view.rerender(<SpeechComposerAction {...props} />);
  expect((screen.getByRole('button', { name: '录音' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: '停止语音输入' })).toBeTruthy();
});
