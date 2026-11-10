import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalWelcomeFlow } from './PersonalWelcomeFlow';
import * as apiClient from '@keeco/shared/api/client';
import { selfMaasProvidersApi } from '@keeco/shared/api';

// These tests cover navigation and form drafts only. No model inference is simulated.
beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  );
  vi.spyOn(selfMaasProvidersApi, 'list').mockResolvedValue({ data: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PersonalWelcomeFlow
        signedIn
        modelState="empty"
        storageKey="navigation"
        onDismiss={() => {}}
        onStart={() => {}}
      />
    </QueryClientProvider>
  );
}
it('allows touch dismissal after a model check failure so device connection stays reachable', () => {
  const dismiss = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalWelcomeFlow
        dialog
        signedIn
        modelState="error"
        storageKey="dismiss-error"
        onDismiss={dismiss}
        onStart={() => {}}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /close|关闭/i }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(selfMaasProvidersApi.list).not.toHaveBeenCalled();
});
it('opens personal choices without requesting credentials until model configuration is selected', () => {
  mount();
  expect(screen.queryByLabelText('API Key')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '个人使用' }));
  expect(screen.getByRole('button', { name: '连接设备' })).toBeTruthy();
  expect(selfMaasProvidersApi.list).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '配置模型' }));
  expect(screen.getByLabelText('API 地址')).toBeTruthy();
  expect(screen.getByLabelText('默认模型（选填）')).toBeTruthy();
});
it('keeps API address and key drafts after going back to personal choices', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: '个人使用' }));
  fireEvent.click(screen.getByRole('button', { name: '配置模型' }));
  fireEvent.change(screen.getByLabelText('API 地址'), {
    target: { value: 'https://example.test/v1' }
  });
  fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'draft-not-submitted' } });
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  fireEvent.click(screen.getByRole('button', { name: '配置模型' }));
  expect((screen.getByLabelText('API 地址') as HTMLInputElement).value).toBe(
    'https://example.test/v1'
  );
  expect((screen.getByLabelText('API Key') as HTMLInputElement).value).toBe('draft-not-submitted');
});

it('accepts the enterprise HTTPS address typed into first use and starts the host authorization', async () => {
  const origin = 'https://enterprise.example.test';
  const request = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path) => {
    if (path === '/api/v1/account/connection') return { mode: 'local', connections: [] };
    if (path.endsWith('/start')) {
      return {
        verificationUrl: origin + '/device/authorize',
        userCode: 'ABCD-1234-EFGH-5678',
        expiresAt: '2030-10-18T23:00:00Z'
      };
    }
    return { state: 'pending' };
  });
  mount();
  fireEvent.click(screen.getByRole('button', { name: '连接企业资源' }));
  fireEvent.change(screen.getByLabelText('企业地址或邀请链接'), {
    target: { value: origin + '/' }
  });
  fireEvent.click(screen.getByRole('button', { name: '继续' }));
  expect(await screen.findByRole('link', { name: '登录并确认' })).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/v1/account/connection/authorization/start', {
    method: 'POST',
    body: { origin }
  });
});
