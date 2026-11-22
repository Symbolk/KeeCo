import { RecordingTestHost } from './RecordingTestHost';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@keeco/shared/auth/AuthContext';
import { fetchAsrPreference, updateAsrPreference, fetchSpeechModels } from './api/asrStream';
import { VoiceInputSettings } from './VoiceInputSettings';

vi.mock('./api/asrStream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/asrStream')>()),
  fetchAsrPreference: vi.fn(),
  updateAsrPreference: vi.fn(),
  fetchSpeechModels: vi.fn()
}));
const key = 'keeco.meeting.speech-default.owner-for-voice-test';
const model = { modelId: 'authorized-asr', name: '会议转写', source: '测试连接' };
const view = (
  <AuthContext.Provider
    value={{ user: { kind: 'local-owner', ownerId: 'owner-for-voice-test' } } as AuthContextValue}
  >
    <VoiceInputSettings purpose="meeting" />
  </AuthContext.Provider>
);
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(fetchSpeechModels).mockResolvedValue([model]);
});

it('only selects a default from model services without fetching provider settings or selecting implicitly', async () => {
  render(view, { wrapper: RecordingTestHost });
  const select = await screen.findByRole('combobox', { name: '默认语音模型' });
  await waitFor(() => expect(select.hasAttribute('disabled')).toBe(false));
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.queryByLabelText('服务提供方')).toBeNull();
  expect(screen.queryByLabelText('AppID')).toBeNull();
  expect(screen.queryByLabelText('API Key')).toBeNull();
  expect(screen.queryByLabelText('识别方式')).toBeNull();
  fireEvent.mouseDown(select);
  expect(screen.queryByText('个人语音服务')).toBeNull();
  fireEvent.click(await screen.findByText('会议转写 · 测试连接'));
  expect(localStorage.getItem(key)).toBe('authorized-asr');
  expect(fetchAsrPreference).not.toHaveBeenCalled();
  expect(updateAsrPreference).not.toHaveBeenCalled();
});
it('restores the shared default when reopened', async () => {
  localStorage.setItem(key, 'authorized-asr');
  render(view, { wrapper: RecordingTestHost });
  await screen.findByText('会议转写 · 测试连接');
  expect(screen.queryByText('所选模型暂不可用')).toBeNull();
});
it('keeps an unavailable saved model without replacing it with another model', async () => {
  localStorage.setItem(key, 'removed-model');
  render(view, { wrapper: RecordingTestHost });
  await screen.findByText('所选模型暂不可用');
  await waitFor(() => expect(fetchSpeechModels).toHaveBeenCalled());
  expect(localStorage.getItem(key)).toBe('removed-model');
});
it('directs empty catalogs to model services and can refresh after a model is added', async () => {
  vi.mocked(fetchSpeechModels).mockResolvedValueOnce([]);
  render(view, { wrapper: RecordingTestHost });
  await screen.findByText('暂无可用的实时转写模型，请先在模型服务中添加或启用。');
  expect(screen.getByRole('link', { name: '管理模型服务' }).getAttribute('href')).toBe(
    '/settings/models?tab=services'
  );
  fireEvent.click(screen.getByRole('button', { name: '刷新转写模型' }));
  await waitFor(() => expect(fetchSpeechModels).toHaveBeenCalledTimes(2));
  const select = screen.getByRole('combobox', { name: '默认语音模型' });
  await waitFor(() => expect(select.hasAttribute('disabled')).toBe(false));
  fireEvent.mouseDown(select);
  await screen.findByText('会议转写 · 测试连接');
  expect(localStorage.getItem(key)).toBeNull();
});
it('retries a failed catalog request while preserving the saved default', async () => {
  localStorage.setItem(key, model.modelId);
  vi.mocked(fetchSpeechModels).mockRejectedValueOnce(new Error('offline'));
  render(view, { wrapper: RecordingTestHost });
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: '刷新转写模型' }));
  await screen.findByText('会议转写 · 测试连接');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(localStorage.getItem(key)).toBe(model.modelId);
});
