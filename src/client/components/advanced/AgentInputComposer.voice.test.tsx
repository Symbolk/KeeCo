import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentInputComposer } from './AgentInputComposer';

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
vi.mock('./useStreamingSpeechInput', () => ({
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

it('opens meeting mode from the microphone without starting dictation', async () => {
  const meeting = vi.fn();
  render(
    <AgentInputComposer
      value="保留草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      voiceActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      voiceMenuLabel="语音与会议"
    />
  );
  const mic = screen.getByRole('button', { name: '语音与会议' });
  fireEvent(
    mic,
    Object.assign(new Event('pointerdown', { bubbles: true }), { isPrimary: true, pointerId: 1 })
  );
  expect(speech.streamStart).not.toHaveBeenCalled();
  fireEvent.click(mic);
  fireEvent.click(await screen.findByRole('menuitem', { name: '会议模式' }));
  expect(meeting).toHaveBeenCalledOnce();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
});

it('keeps short dictation available through the same microphone menu', async () => {
  speech.available = true;
  speech.preference.mockResolvedValue({ mode: 'stream' });
  const meeting = vi.fn();
  render(
    <AgentInputComposer
      value="保留草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      voiceActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      voiceMenuLabel="语音与会议"
    />
  );
  await waitFor(() => expect(speech.preference).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '语音与会议' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '语音输入' }));
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(meeting).not.toHaveBeenCalled();
});

it('keeps voice settings reachable without starting a second capture during a meeting', async () => {
  const meeting = vi.fn();
  const settings = vi.fn();
  render(
    <AgentInputComposer
      value="草稿"
      onValueChange={vi.fn()}
      onSubmit={vi.fn()}
      voiceActions={[{ id: 'meeting', label: '会议模式', onExecute: meeting }]}
      voiceMenuLabel="语音与会议"
      voiceDisabledReason="会议正在使用麦克风"
      onVoiceSettings={settings}
    />
  );
  const mic = screen.getByTitle('会议正在使用麦克风');
  expect((mic as HTMLButtonElement).disabled).toBe(false);
  fireEvent(
    mic,
    Object.assign(new Event('pointerdown', { bubbles: true }), { isPrimary: true, pointerId: 1 })
  );
  fireEvent.click(mic);
  expect(
    ((await screen.findByRole('menuitem', { name: '语音输入' })) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('menuitem', { name: '语音设置' }));
  expect(settings).toHaveBeenCalledOnce();
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
  expect(meeting).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
    '草稿'
  );
});

it('explains unavailable local ASR without starting recognition or changing the draft', async () => {
  const change = openComposer();
  const mic = screen.getByRole('button', { name: '语音输入不可用，查看原因' });
  fireEvent(
    mic,
    Object.assign(new Event('pointerdown', { bubbles: true }), { isPrimary: true, pointerId: 1 })
  );
  await screen.findByText(/当前设备的语音服务不可用/);
  fireEvent(
    mic,
    Object.assign(new Event('pointerup', { bubbles: true }), { isPrimary: true, pointerId: 1 })
  );
  fireEvent.click(mic);
  await screen.findByText(/当前设备的语音服务不可用/);
  expect(browserStart).not.toHaveBeenCalled();
  expect(speech.streamStart).not.toHaveBeenCalled();
  expect(speech.preference).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(screen.queryByText(/浏览器设置中允许/)).toBeNull();
});

it('does not treat an exposed Web Speech constructor as a desktop recognizer', async () => {
  speech.available = true;
  openComposer();
  fireEvent.click(screen.getByRole('button', { name: '语音输入不可用，查看原因' }));
  await screen.findByText(/桌面应用不支持浏览器语音识别/);
  expect(browserStart).not.toHaveBeenCalled();
});

it('uses the explicitly selected stream service on a capable desktop host', async () => {
  speech.available = true;
  speech.preference.mockResolvedValue({ mode: 'stream' });
  openComposer();
  const mic = await screen.findByRole('button', { name: '开始语音输入' });
  fireEvent.click(mic);
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(browserStart).not.toHaveBeenCalled();
});

it('keeps a pointer tap recording instead of racing stop and a second start', async () => {
  speech.available = true;
  speech.preference.mockResolvedValue({ mode: 'stream' });
  openComposer();
  const mic = await screen.findByRole('button', { name: '开始语音输入' });
  fireEvent(
    mic,
    Object.assign(new Event('pointerdown', { bubbles: true }), {
      isPrimary: true,
      pointerId: 1,
      clientY: 0
    })
  );
  fireEvent(
    mic,
    Object.assign(new Event('pointerup', { bubbles: true }), {
      isPrimary: true,
      pointerId: 1,
      clientY: 0
    })
  );
  fireEvent.click(mic);
  expect(speech.streamStart).toHaveBeenCalledOnce();
  expect(speech.streamStop).not.toHaveBeenCalled();
});

it('retains browser recognition without requiring a backend ASR service', async () => {
  vi.stubGlobal('keecoHost', undefined);
  openComposer();
  fireEvent.click(screen.getByRole('button', { name: '开始语音输入' }));
  await waitFor(() => expect(browserStart).toHaveBeenCalledOnce());
  expect(speech.streamStart).not.toHaveBeenCalled();
});

it('refreshes the composer after voice settings are saved without reloading the app', async () => {
  speech.available = true;
  openComposer();
  await waitFor(() => expect(speech.preference).toHaveBeenCalled());
  speech.preference.mockResolvedValue({ mode: 'stream' });
  window.dispatchEvent(new Event('keeco:asr-preference-changed'));
  fireEvent.click(await screen.findByRole('button', { name: '开始语音输入' }));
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
      onVoiceSettings={settings}
    />
  );
  await screen.findByText('流式语音识别未配置');
  expect(screen.queryByText(/在系统设置的隐私权限/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '语音设置' }));
  expect(settings).toHaveBeenCalledOnce();
});
