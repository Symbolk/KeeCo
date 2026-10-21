import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeetingTranscriptionHandlers } from '../pages/meetingTranscription';

const state = vi.hoisted(() => ({
  preference: vi.fn(),
  handlers: undefined as MeetingTranscriptionHandlers | undefined,
  dispose: vi.fn()
}));
vi.mock('../../shared/api/asrStream', () => ({ fetchAsrPreference: state.preference }));
vi.mock('../pages/meetingTranscription', () => ({
  formatMeetingClock: () => '00:02',
  MeetingTranscriptionController: class {
    constructor(handlers: MeetingTranscriptionHandlers) {
      state.handlers = handlers;
    }
    async start() {
      state.handlers!.onSnapshot({
        phase: 'recording',
        startedAt: Date.now(),
        charCount: 0,
        bufferedChars: 0,
        interimText: ''
      });
    }
    async stop() {
      state.handlers!.onStable?.('最后一句', 2000);
      state.handlers!.onSnapshot({
        phase: 'idle',
        startedAt: null,
        charCount: 0,
        bufferedChars: 0,
        interimText: ''
      });
      return {
        audioBlob: new Blob(['audio'], { type: 'audio/webm' }),
        audioLimitExceeded: false,
        remainingText: '最后一句',
        elapsedMs: 2000,
        charCount: 0
      };
    }
    dispose = state.dispose;
  }
}));
import { SessionMeetingRecorder } from './SessionMeetingRecorder';

beforeEach(() => {
  state.preference.mockResolvedValue({ mode: 'stream', configured: true });
  state.dispose.mockClear();
  state.handlers = undefined;
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:meeting'), revokeObjectURL: vi.fn() })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const onTranscript = vi.fn(),
    onFiles = vi.fn().mockResolvedValue(undefined),
    onBusyChange = vi.fn();
  const view = render(
    <MemoryRouter>
      <SessionMeetingRecorder
        onTranscript={onTranscript}
        onFiles={onFiles}
        onBusyChange={onBusyChange}
        onClose={vi.fn()}
      />
    </MemoryRouter>
  );
  return { ...view, onTranscript, onFiles, onBusyChange };
}

it('requires personal ASR configuration before opening the microphone', async () => {
  state.preference.mockResolvedValue({ mode: 'stream', configured: false });
  setup();
  fireEvent.click(screen.getByRole('button', { name: '开始会议录音' }));
  expect((await screen.findByRole('alert')).textContent).toContain('保存个人语音服务');
  expect(state.handlers).toBeUndefined();
});

it('persists stable sentences only, includes the stop tail and saves real recording/transcript files', async () => {
  const view = setup();
  fireEvent.click(screen.getByRole('button', { name: '开始会议录音' }));
  await screen.findByRole('button', { name: '停止并保存会议录音' });
  act(() => {
    state.handlers!.onSnapshot({
      phase: 'recording',
      startedAt: Date.now(),
      charCount: 0,
      bufferedChars: 0,
      interimText: '临时猜测'
    });
    state.handlers!.onStable?.('确认第一项', 1000);
  });
  expect(view.onTranscript).toHaveBeenCalledTimes(1);
  expect(view.onTranscript.mock.calls[0]![0]).toContain('确认第一项');
  fireEvent.click(screen.getByRole('button', { name: '停止并保存会议录音' }));
  await waitFor(() => expect(view.onFiles).toHaveBeenCalledOnce());
  expect(view.onTranscript.mock.calls[1]![0]).toContain('最后一句');
  const files = view.onFiles.mock.calls[0]![0] as File[];
  expect(files.map((file) => [file.name, file.type])).toEqual([
    ['会议录音.webm', 'audio/webm'],
    ['会议转写.txt', 'text/plain']
  ]);
  expect((await screen.findByLabelText('会议录音回放')).getAttribute('src')).toBe('blob:meeting');
  view.unmount();
  expect(state.dispose).toHaveBeenCalledOnce();
});

it('keeps a downloadable recording if attachment upload fails', async () => {
  const view = setup();
  view.onFiles.mockRejectedValue(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: '开始会议录音' }));
  fireEvent.click(await screen.findByRole('button', { name: '停止并保存会议录音' }));
  expect((await screen.findByRole('alert')).textContent).toContain('附件保存失败');
  expect((await screen.findByRole('link', { name: '下载会议录音' })).getAttribute('download')).toBe(
    '会议录音.webm'
  );
});
