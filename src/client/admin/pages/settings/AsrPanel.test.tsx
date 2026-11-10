import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsrPanel } from './AsrPanel';

const { settings, save } = vi.hoisted(() => ({
  settings: {
    enabled: true,
    provider: 'aliyun_dashscope',
    providerConfig: { apiKey: { configured: true, last4: 'ab12' } }
  },
  save: vi.fn().mockResolvedValue({})
}));

vi.mock('@keeco/shared/hooks', () => ({
  useAsrSettings: () => ({ data: settings, isLoading: false, error: null }),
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
  settings.providerConfig.apiKey = { configured: true, last4: 'ab12' };
});

describe('ASR secret mask presentation', () => {
  it('renders an unconfigured account without a provider and requires a selection before saving', () => {
    settings.provider = '';
    settings.enabled = false;
    render(
      <AntdApp>
        <AsrPanel tenantEnabled canManage />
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
        <AsrPanel tenantEnabled canManage />
      </AntdApp>
    );
    const input = screen.getByLabelText('settings.asr.providers.aliyun_dashscope.fields.apiKey');
    expect(input.getAttribute('placeholder')).toBe('••••ab12');
    expect(input.getAttribute('value')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        enabled: true,
        provider: 'aliyun_dashscope',
        providerConfig: {}
      })
    );
  });

  it('does not mistake an unconfigured mask object for an existing credential', () => {
    settings.providerConfig.apiKey = { configured: false, last4: '' };
    render(
      <AntdApp>
        <AsrPanel tenantEnabled canManage />
      </AntdApp>
    );
    expect(screen.getByText('settings.asr.secretMissing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'settings.asr.save' }));
    expect(save).not.toHaveBeenCalled();
  });
});
