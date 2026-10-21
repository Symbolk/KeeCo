import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selfModelsApi, selfMaasCatalogApi, selfMaasProvidersApi } from '@keeco/shared/api';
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
  expect(screen.getByRole('status').textContent).toContain('当前没有可选择的模型');
  expect(screen.getByRole('link', { name: '查看企业资源' }).getAttribute('href')).toBe('/profile');
  expect(screen.getByRole('link', { name: '管理模型服务' }).getAttribute('href')).toBe(
    '/profile/model-access'
  );
  expect(request).toHaveBeenCalled();
});

it('loads a personal provider from the recovery picker and saves the backend model ID', async () => {
  const provider = {
    id: 'personal-provider',
    name: '个人供应商',
    providerKey: 'openai',
    status: 'active',
    credentialStatus: 'ok'
  };
  vi.mocked(selfMaasProvidersApi.list).mockResolvedValue({ data: [provider] } as never);
  vi.spyOn(selfMaasCatalogApi, 'list').mockResolvedValue({
    data: [
      {
        id: 'saved-catalog-id',
        providerId: provider.id,
        modelId: 'upstream',
        upstreamModelId: 'upstream',
        displayName: '我的模型',
        status: 'enabled'
      }
    ]
  } as never);
  const discover = vi.spyOn(selfMaasProvidersApi, 'discoverModels').mockResolvedValue({ data: [] });
  let saved = false;
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (options?.method === 'POST') saved = true;
    if (saved)
      return Response.json({
        defaultModelId: 'saved-catalog-id',
        effectiveModelId: 'saved-catalog-id',
        displayName: '我的模型',
        available: true
      });
    return Response.json({
      defaultModelId: 'auto',
      effectiveModelId: null,
      displayName: null,
      available: false
    });
  });
  mount();
  await screen.findByText(/当前没有可选择的模型/);
  await waitFor(() => expect(selfMaasProvidersApi.list).toHaveBeenCalled());
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '会话默认模型' }));
  fireEvent.click(await screen.findByText('我的模型 · 个人供应商'));
  await screen.findByText('默认模型：我的模型 · 默认');
  expect(discover).toHaveBeenCalledWith(provider.id);
  expect(
    request.mock.calls.some(
      ([, options]) => options?.body === JSON.stringify({ defaultModelId: 'saved-catalog-id' })
    )
  ).toBe(true);
});
