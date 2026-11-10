import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  selfMaasProvidersApi,
  selfMaasCatalogApi,
  type SelfMaasProviderView
} from '@keeco/shared/api';
import { ModelSetupWizard } from './ModelConnectionForm';

// UI and provider-directory metadata only; no model inference is replaced or exercised.
const provider = {
  id: 'saved-provider',
  name: 'Service',
  baseUrl: 'https://example.test/v1',
  status: 'active'
} as SelfMaasProviderView;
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
  vi.spyOn(selfMaasProvidersApi, 'create').mockResolvedValue(provider);
  vi.spyOn(selfMaasProvidersApi, 'update').mockResolvedValue(provider);
  vi.spyOn(selfMaasProvidersApi, 'discoverModels').mockResolvedValue({
    data: [{ id: 'model-a', displayName: 'Friendly' }, { id: 'model-b' }]
  });
  vi.spyOn(selfMaasCatalogApi, 'create');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function mount() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      <ModelSetupWizard embedded storageKey="discovery-ui" onClose={() => {}} />
    </QueryClientProvider>
  );
}
function fillConnection() {
  fireEvent.change(screen.getByLabelText('API 地址'), { target: { value: provider.baseUrl } });
  fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'not-a-real-key' } });
}
const load = () => fireEvent.click(screen.getByRole('button', { name: '加载模型' }));

it('validates connection fields before saving or discovering', async () => {
  mount();
  load();
  await screen.findByText('请填写 API 地址');
  expect(selfMaasProvidersApi.create).not.toHaveBeenCalled();
  expect(selfMaasProvidersApi.discoverModels).not.toHaveBeenCalled();
});

it('loads searchable choices without creating a model and clears them when the source changes', async () => {
  mount();
  fillConnection();
  load();
  await screen.findByText('Friendly · model-a');
  expect(selfMaasProvidersApi.discoverModels).toHaveBeenCalledWith(provider.id, 'openai.chat');
  fireEvent.click(screen.getByText('Friendly · model-a'));
  const input = screen.getByLabelText('默认模型（选填）') as HTMLInputElement;
  expect(input.value).toBe('model-a');
  expect(selfMaasCatalogApi.create).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('API 地址'), {
    target: { value: 'https://other.test/v1' }
  });
  expect(input.value).toBe('');
  fireEvent.focus(input);
  fireEvent.mouseDown(input);
  expect(screen.queryByRole('option', { name: /model-a/ })).toBeNull();
  load();
  await waitFor(() =>
    expect(selfMaasProvidersApi.update).toHaveBeenCalledWith(
      provider.id,
      expect.objectContaining({ baseUrl: 'https://other.test/v1' })
    )
  );
  expect(selfMaasProvidersApi.create).toHaveBeenCalledTimes(1);
});

it('preserves manual input and the saved provider after discovery fails, then retries', async () => {
  vi.mocked(selfMaasProvidersApi.discoverModels).mockRejectedValueOnce(new Error('unsupported'));
  mount();
  fillConnection();
  const input = screen.getByLabelText('默认模型（选填）') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'manual-model' } });
  load();
  await screen.findByRole('alert');
  expect(input.value).toBe('manual-model');
  expect((screen.getByLabelText('API Key') as HTMLInputElement).value).toBe('not-a-real-key');
  load();
  await waitFor(() => expect(selfMaasProvidersApi.discoverModels).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(selfMaasProvidersApi.create).toHaveBeenCalledTimes(1);
});

it('shows an empty directory distinctly and leaves manual entry available', async () => {
  vi.mocked(selfMaasProvidersApi.discoverModels).mockResolvedValue({ data: [] });
  mount();
  fillConnection();
  load();
  await screen.findByText('服务未返回模型列表，可手动输入模型名称。');
  const input = screen.getByLabelText('默认模型（选填）') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'custom-model' } });
  expect(input.value).toBe('custom-model');
});

it('does not duplicate an in-flight discovery or allow verification while loading', async () => {
  let finish!: (value: { data: [] }) => void;
  vi.mocked(selfMaasProvidersApi.discoverModels).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  mount();
  fillConnection();
  load();
  await waitFor(() => expect(selfMaasProvidersApi.discoverModels).toHaveBeenCalledTimes(1));
  load();
  expect(
    (screen.getByRole('button', { name: '验证并开始使用' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(selfMaasProvidersApi.create).toHaveBeenCalledTimes(1);
  await act(async () => finish({ data: [] }));
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: '验证并开始使用' }) as HTMLButtonElement).disabled
    ).toBe(false)
  );
});
