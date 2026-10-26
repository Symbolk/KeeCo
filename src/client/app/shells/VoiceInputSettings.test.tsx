import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAsrPreference, updateAsrPreference } from '@keeco/shared/api';
import { VoiceInputSettings } from './VoiceInputSettings';

vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  fetchAsrPreference: vi.fn(),
  updateAsrPreference: vi.fn()
}));

const configured = {
  mode: 'stream' as const,
  provider: 'xfyun_rtasr',
  configured: true,
  providerConfig: { appId: 'saved-app', apiKey: { configured: true, last4: '1234' } }
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchAsrPreference).mockResolvedValue(configured);
  vi.mocked(updateAsrPreference).mockResolvedValue(configured);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openSettings() {
  render(<VoiceInputSettings />);
  await screen.findByRole('form', { name: '个人语音服务' });
}

describe('VoiceInputSettings', () => {
  it('configures meeting streaming without navigating or silently changing the saved dictation mode', async () => {
    vi.mocked(fetchAsrPreference).mockResolvedValue({ ...configured, mode: 'browser' });
    render(<VoiceInputSettings purpose="meeting" />);
    await screen.findByRole('form', { name: '个人语音服务' });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(updateAsrPreference).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存语音服务' }));
    await waitFor(() =>
      expect(updateAsrPreference).toHaveBeenCalledWith({
        mode: 'stream',
        provider: 'xfyun_rtasr',
        providerConfig: { appId: 'saved-app' }
      })
    );
    await screen.findByText('个人语音服务已保存');
  });
  it('prevents choosing browser recognition inside the desktop app', async () => {
    vi.stubGlobal('keecoHost', { version: 1, getStatus: vi.fn(), onStatus: vi.fn() });
    await openSettings();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '识别方式' }));
    const browser = await screen.findByText('浏览器识别');
    expect(browser.closest('.ant-select-item-option-disabled')).toBeTruthy();
    fireEvent.click(browser);
    expect(updateAsrPreference).not.toHaveBeenCalled();
  });
  it('only offers providers and modes implemented by the trusted host', async () => {
    vi.mocked(fetchAsrPreference).mockResolvedValue({
      mode: 'stream',
      configured: false,
      availableProviders: ['openai_compatible'],
      availableModes: ['stream']
    });
    await openSettings();
    expect(screen.queryByLabelText('AppID')).toBeNull();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '服务提供方' }));
    expect(screen.queryByText('阿里云百炼 Paraformer')).toBeNull();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '识别方式' }));
    expect(
      (await screen.findByText('浏览器识别')).closest('.ant-select-item-option-disabled')
    ).toBeTruthy();
    expect(updateAsrPreference).not.toHaveBeenCalled();
  });
  it('preserves nonsecret fields when replacing a key and never renders a saved secret', async () => {
    await openSettings();
    const key = screen.getByLabelText('API Key', { selector: 'input' });
    expect((key as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '保存语音服务' }).hasAttribute('disabled')).toBe(
      true
    );
    fireEvent.change(key, { target: { value: 'replacement-test-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存语音服务' }));
    await waitFor(() =>
      expect(updateAsrPreference).toHaveBeenCalledWith({
        mode: 'stream',
        provider: 'xfyun_rtasr',
        providerConfig: { appId: 'saved-app', apiKey: 'replacement-test-key' }
      })
    );
    await screen.findByText('个人语音服务已保存');
    expect((key as HTMLInputElement).value).toBe('');
  });

  it('requires new provider credentials instead of reusing the previous provider mask', async () => {
    await openSettings();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '服务提供方' }));
    fireEvent.click(await screen.findByText('阿里云百炼 Paraformer'));
    expect(screen.queryByLabelText('AppID')).toBeNull();
    expect(screen.queryByText('必填 · 已保存')).toBeNull();
    const save = screen.getByRole('button', { name: '保存语音服务' });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('API Key', { selector: 'input' }), {
      target: { value: 'new-provider-key' }
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(updateAsrPreference).toHaveBeenCalledWith({
        mode: 'stream',
        provider: 'aliyun_dashscope',
        providerConfig: { apiKey: 'new-provider-key' }
      })
    );
  });

  it('keeps the saved mode selected when an update fails', async () => {
    vi.mocked(updateAsrPreference).mockRejectedValueOnce(new Error('offline'));
    await openSettings();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '识别方式' }));
    fireEvent.click(await screen.findByText('浏览器识别'));
    await screen.findByRole('alert');
    expect(
      screen.getByRole('combobox', { name: '识别方式' }).closest('.ant-select')?.textContent
    ).toContain('流式识别');
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('retries failed reads without allowing an uninitialized preference to overwrite the server', async () => {
    vi.mocked(fetchAsrPreference).mockRejectedValueOnce(new Error('offline'));
    render(<VoiceInputSettings />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    await screen.findByRole('form', { name: '个人语音服务' });
    expect(updateAsrPreference).not.toHaveBeenCalled();
  });

  it('allows clearing optional text while retaining the masked key and required fields', async () => {
    vi.mocked(fetchAsrPreference).mockResolvedValue({
      ...configured,
      provider: 'openai_compatible',
      providerConfig: {
        baseUrl: 'wss://example.test/asr',
        model: 'old-model',
        apiKey: { configured: true }
      }
    });
    await openSettings();
    fireEvent.change(screen.getByLabelText('模型', { selector: 'input' }), {
      target: { value: '' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存语音服务' }));
    await waitFor(() =>
      expect(updateAsrPreference).toHaveBeenCalledWith({
        mode: 'stream',
        provider: 'openai_compatible',
        providerConfig: { baseUrl: 'wss://example.test/asr' }
      })
    );
  });
});
