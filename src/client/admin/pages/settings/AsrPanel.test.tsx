import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AsrSettings } from '@keeco/shared/api';
import { AsrPanel } from './AsrPanel';

const { settings, save, queryState } = vi.hoisted(() => ({
  settings: {
    enabled: true,
    provider: 'aliyun_dashscope',
    providerConfig: { apiKey: { configured: true, last4: 'ab12' } }
  } as AsrSettings,
  queryState: { error: null as Error | null },
  save: vi.fn().mockResolvedValue({})
}));

vi.mock('@keeco/shared/hooks', () => ({
  useAsrSettings: () => ({ data: { ...settings }, isLoading: false, error: queryState.error }),
  useUpdateAsrSettings: () => ({ mutateAsync: save, isPending: false })
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));

afterEach(cleanup);
beforeEach(() => {
  save.mockClear();
  settings.provider = 'aliyun_dashscope';
  settings.enabled = true;
  queryState.error = null;
  settings.providerConfig = { apiKey: { configured: true, last4: 'ab12' } };
});

describe('ASR secret mask presentation', () => {
  it('renders an unconfigured account without a provider and requires a selection before saving', () => {
    settings.provider = '';
    settings.enabled = false;
    render(
      <AntdApp>
        <AsrPanel tenantId="enterprise" canManage />
      </AntdApp>
    );
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'settings.asr.save' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
  it('shows a readable mask and preserves the saved secret when saving unrelated settings', async () => {
    render(
      <AntdApp>
        <AsrPanel tenantId="enterprise" canManage />
      </AntdApp>
    );
    const input = screen.getByLabelText('settings.asr.providers.aliyun_dashscope.fields.apiKey');
    expect(input.getAttribute('placeholder')).toBe('••••ab12');
    expect(input.getAttribute('value')).toBe('');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        enabled: false,
        provider: 'aliyun_dashscope',
        providerConfig: {}
      })
    );
  });

  it('does not mistake an unconfigured mask object for an existing credential', () => {
    settings.providerConfig.apiKey = { configured: false, last4: '' };
    render(
      <AntdApp>
        <AsrPanel tenantId="enterprise" canManage />
      </AntdApp>
    );
    expect(screen.getByText('settings.asr.secretMissing')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
    expect(save).not.toHaveBeenCalled();
  });
});

it('保留草稿并允许清空可选字段；失败后可重试，成功后清除输入的密钥', async () => {
  settings.provider = 'openai_compatible';
  settings.providerConfig = {
    baseUrl: 'wss://example.test',
    model: 'old',
    language: 'zh',
    apiKey: { configured: true, last4: 'abcd' }
  };
  const panel = (
    <AntdApp>
      <AsrPanel tenantId="enterprise" canManage />
    </AntdApp>
  );
  const view = render(panel);
  const model = screen.getByLabelText(
    'settings.asr.providers.openai_compatible.fields.model'
  ) as HTMLInputElement;
  const key = screen.getByLabelText(
    'settings.asr.providers.openai_compatible.fields.apiKey'
  ) as HTMLInputElement;
  fireEvent.change(model, { target: { value: '' } });
  fireEvent.change(key, { target: { value: 'changed' } });
  settings.providerConfig.language = 'en';
  queryState.error = new Error('unavailable');
  view.rerender(
    <AntdApp>
      <AsrPanel tenantId="enterprise" canManage />
    </AntdApp>
  );
  expect(screen.getByText('重新读取配置失败')).toBeTruthy();
  expect(model.value).toBe('');
  expect(key.value).toBe('changed');
  save.mockRejectedValueOnce(new Error('写入失败'));
  fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
  await screen.findByText('写入失败');
  expect(key.value).toBe('changed');
  fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
  await waitFor(() => expect(key.value).toBe(''));
  expect(save).toHaveBeenLastCalledWith({
    provider: 'openai_compatible',
    enabled: true,
    providerConfig: { model: '', apiKey: 'changed' }
  });
});
