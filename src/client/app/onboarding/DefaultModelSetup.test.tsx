import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selfModelsApi, selfMaasProvidersApi } from '@keeco/shared/api';
import { DefaultModelSetup } from './DefaultModelSetup';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'owner' }, status: 'authenticated' })
}));
vi.mock('./ModelConnectionForm', () => ({ ModelSetupWizard: () => null }));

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
  vi.spyOn(selfModelsApi, 'listExecution').mockResolvedValue({ data: [] });
  vi.spyOn(selfMaasProvidersApi, 'list').mockResolvedValue({ data: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DefaultModelSetup onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it('explains the unavailable connected selection and offers valid recovery destinations', async () => {
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      defaultModelId: 'connected/old',
      effectiveModelId: null,
      displayName: 'Old',
      available: false
    })
  );
  mount();
  await screen.findByText('所选企业模型当前不可用。请查看企业资源与授权，或选择其他模型。');
  expect(screen.getByRole('status').textContent).toContain('暂无可用模型');
  expect(screen.getByRole('link', { name: '查看企业资源' }).getAttribute('href')).toBe('/profile');
  expect(screen.getByRole('link', { name: '管理模型服务' }).getAttribute('href')).toBe(
    '/profile/model-access'
  );
  expect(request).toHaveBeenCalled();
});

it('reuses welcome choices when no default or catalog exists', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      defaultModelId: 'auto',
      effectiveModelId: null,
      displayName: null,
      available: false
    })
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '个人使用' }));
  expect(screen.getByRole('button', { name: '配置模型' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '连接设备' })).toBeTruthy();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});

it('does not replace a failed default read with first-time welcome choices', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ error: { code: 'unavailable', message: 'unavailable' } }, { status: 400 })
  );
  mount();
  await screen.findByText('默认模型读取失败，请重试。', {}, { timeout: 10000 });
  expect(screen.queryByRole('button', { name: '个人使用' })).toBeNull();
  expect(screen.getByRole('button', { name: '刷新模型' })).toBeTruthy();
});
