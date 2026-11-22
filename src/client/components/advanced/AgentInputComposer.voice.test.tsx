import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentInputComposer as Composer, type AgentInputComposerProps } from './AgentInputComposer';
import { RecordingTestHost } from '../../../../packages/plugins/src/modules/speech/client/RecordingTestHost';
function AgentInputComposer(props: AgentInputComposerProps) {
  return (
    <RecordingTestHost>
      <Composer {...props} />
    </RecordingTestHost>
  );
}

const speech = vi.hoisted(() => ({
  available: false,
  error: undefined as string | undefined,
  preference: vi.fn(),
  streamStart: vi.fn(),
  streamStop: vi.fn()
}));

vi.mock('../../shared/host/useHostFeature', () => ({
  useHostFeature: () => speech.available
}));
vi.mock('@keeco/shared/pluginUI/speech', () => ({
  useSpeechServices: () => ({
    fetchPreference: speech.preference,
    subscribePreference: (listener: () => void) => {
      window.addEventListener('keeco:asr-preference-changed', listener);
      return () => window.removeEventListener('keeco:asr-preference-changed', listener);
    }
  })
}));
vi.mock('../../../../packages/plugins/src/modules/speech/client/useStreamingSpeechInput', () => ({
  useStreamingSpeechInput: () => ({
    supported: true,
    status: 'idle',
    error: speech.error,
    startListening: speech.streamStart,
    toggleListening: speech.streamStart,
    stopListening: speech.streamStop,
    clearError: vi.fn()
  })
}));

const browserStart = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  speech.available = false;
  speech.error = undefined;
  speech.preference.mockResolvedValue({ mode: 'browser' });
  vi.stubGlobal('keecoHost', { version: 1, getStatus: vi.fn(), onStatus: vi.fn() });
  vi.stubGlobal(
    'webkitSpeechRecognition',
    class {
      start = browserStart;
      stop = vi.fn();
      abort = vi.fn();
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openComposer() {
  const onValueChange = vi.fn();
  render(
    <AgentInputComposer value="保留我的草稿" onValueChange={onValueChange} onSubmit={vi.fn()} />
  );
  return onValueChange;
}

it('opens recording directly without starting dictation', async () => {
  const meeting = vi.fn();
  render(
    <AgentInputComposer
      value="保留草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      slotActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      slotActionsLabel="语音与会议"
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '会议模式' }));
  expect(meeting).toHaveBeenCalledOnce();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
});

it('starts dictation directly beside the recording action', async () => {
  speech.available = true;
  speech.preference.mockResolvedValue({ mode: 'stream' });
  const meeting = vi.fn();
  render(
    <AgentInputComposer
      value="保留草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      slotActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      slotActionsLabel="语音与会议"
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '语音输入' }));
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(meeting).not.toHaveBeenCalled();
});

it('disables dictation during a meeting without exposing redundant settings', async () => {
  const meeting = vi.fn();
  const settings = vi.fn();
  render(
    <AgentInputComposer
      value="草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      slotActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      slotActionsLabel="语音与会议"
      slotDisabledReason="会议正在使用麦克风"
      onConfigureActions={settings}
    />
  );
  const mic = await screen.findByRole('button', { name: '语音输入' });
  expect((mic as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('语音与录制设置')).toBeNull();
  expect(settings).not.toHaveBeenCalled();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
  expect(meeting).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
    '草稿'
  );
});

async function startDictation() {
  fireEvent.click(await screen.findByRole('button', { name: '语音输入' }));
}
it('explains unavailable local ASR inline without starting recognition or changing the draft', async () => {
  const change = openComposer();
  await startDictation();
  await screen.findByText(/当前设备的语音服务不可用/);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});
it('does not treat a Web Speech constructor as a desktop recognizer', async () => {
  speech.available = true;
  openComposer();
  await startDictation();
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(speech.preference).not.toHaveBeenCalled();
  expect(browserStart).not.toHaveBeenCalled();
});
it('uses the explicitly selected stream service on a capable desktop host', async () => {
  speech.available = true;
  speech.preference.mockResolvedValue({ mode: 'stream' });
  openComposer();
  await startDictation();
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(browserStart).not.toHaveBeenCalled();
});
it('uses the same model service on the web without falling back to browser recognition', async () => {
  vi.stubGlobal('keecoHost', undefined);
  openComposer();
  await startDictation();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).toHaveBeenCalledOnce();
});
it('ignores legacy provider preference events', async () => {
  speech.available = true;
  openComposer();
  speech.preference.mockResolvedValue({ mode: 'stream' });
  window.dispatchEvent(new Event('keeco:asr-preference-changed'));
  expect(speech.preference).not.toHaveBeenCalled();
  await startDictation();
  expect(speech.streamStart).toHaveBeenCalledOnce();
});

it('takes mobile owners straight to settings for an unconfigured service', async () => {
  vi.stubGlobal('__keecoNativeBridge', { request: vi.fn() });
  vi.stubGlobal('keecoHost', undefined);
  speech.available = true;
  speech.error = '流式语音识别未配置';
  const settings = vi.fn();
  render(
    <AgentInputComposer
      value="原草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      onConfigureActions={settings}
    />
  );
  await screen.findByText('流式语音识别未配置');
  expect(screen.queryByText(/在系统设置的隐私权限/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '打开语音插件' }));
  expect(settings).toHaveBeenCalledOnce();
});
