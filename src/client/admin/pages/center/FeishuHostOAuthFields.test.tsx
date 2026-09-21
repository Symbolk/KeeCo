import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Form } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostOAuthSettings } from '@tlaic/shared/api';
import { FeishuHostOAuthFields } from './FeishuHostOAuthFields';
import type { HostOAuthFormValues } from './hostOAuthForm';

const emptySettings: HostOAuthSettings = {
  provider: 'feishu',
  enabled: false,
  hasClientSecret: false,
  hasEventVerificationToken: false,
  hasEventEncryptKey: false,
  messagingEnabled: false,
  messagingReady: false
};

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(async () => {
  cleanup();
  try {
    await vi.runOnlyPendingTimersAsync();
  } finally {
    vi.useRealTimers();
  }
});

function TestForm() {
  const [form] = Form.useForm<HostOAuthFormValues>();
  return (
    <Form<HostOAuthFormValues>
      form={form}
      layout="vertical"
      initialValues={{
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: false,
        clientId: 'cli-test',
        clientSecret: 'secret',
        redirectUri: ''
      }}
    >
      <FeishuHostOAuthFields
        botLink=""
        botLinkLoading={false}
        eventCallbackUrl="https://example.com/api/v1/feishu/events"
        form={form}
        onCopyBotLink={vi.fn()}
        onCopyEventCallback={vi.fn()}
        onLoadBotLink={vi.fn()}
        settings={emptySettings}
      />
    </Form>
  );
}

describe('FeishuHostOAuthFields', () => {
  it('keeps webhook credentials hidden in the recommended long-connection flow', () => {
    render(<TestForm />);

    expect(screen.getByText('默认使用长连接（推荐）')).toBeTruthy();
    expect(screen.queryByLabelText('Verification Token')).toBeNull();
  });

  it('asks for a Verification Token only after webhook fallback is enabled', async () => {
    render(<TestForm />);

    fireEvent.click(screen.getByRole('switch', { name: '同时启用 Webhook 回退' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Verification Token')).toBeTruthy();
      expect(screen.getByLabelText('Encrypt Key')).toBeTruthy();
    });
  });
});
