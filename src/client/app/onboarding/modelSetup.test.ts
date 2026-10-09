import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  selfMaasProvidersApi,
  selfMaasCatalogApi,
  runtimeModelPreferenceApi
} from '@tlaic/shared/api';
import { saveModelSetup, setupStorageKey, type SetupProgress } from './modelSetup';

vi.mock('@tlaic/shared/api', () => ({
  selfMaasProvidersApi: { create: vi.fn(), update: vi.fn(), testConnection: vi.fn() },
  selfMaasCatalogApi: { create: vi.fn(), update: vi.fn() },
  runtimeModelPreferenceApi: { update: vi.fn() }
}));

const values = {
  name: 'My model',
  baseUrl: 'https://example.com/v1/',
  apiKey: 'test-key',
  upstreamModelId: 'real-model',
  protocol: 'anthropic.messages' as const
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(selfMaasProvidersApi.create).mockResolvedValue({ id: 'p1' } as never);
  vi.mocked(selfMaasProvidersApi.testConnection).mockResolvedValue({ status: 'passed' } as never);
  vi.mocked(selfMaasCatalogApi.create).mockResolvedValue({ id: 'm1' } as never);
});

describe('personal model setup', () => {
  it('tests the selected model before creating its protocol route and default', async () => {
    await saveModelSetup(values, { providerKey: 'setup-1' }, vi.fn());
    expect(selfMaasProvidersApi.testConnection).toHaveBeenCalledWith({
      providerId: 'p1',
      upstreamModelId: 'real-model',
      protocol: 'anthropic.messages'
    });
    expect(selfMaasCatalogApi.create).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'p1',
        protocol: 'anthropic.messages',
        upstreamModelId: 'real-model'
      })
    );
    expect(runtimeModelPreferenceApi.update).toHaveBeenCalledWith({
      modelScope: 'personal',
      defaultModelId: 'm1',
      defaultModelName: 'real-model'
    });
    expect(vi.mocked(selfMaasProvidersApi.testConnection).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(selfMaasCatalogApi.create).mock.invocationCallOrder[0]!
    );
  });

  it('does not publish a failed model and reuses the provider when retrying', async () => {
    const progress: SetupProgress = { providerKey: 'setup-1' };
    vi.mocked(selfMaasProvidersApi.testConnection).mockResolvedValueOnce({
      status: 'failed',
      failureKind: 'auth_rejected'
    } as never);
    await expect(saveModelSetup(values, progress, vi.fn())).rejects.toThrow('密钥');
    expect(selfMaasCatalogApi.create).not.toHaveBeenCalled();
    expect(runtimeModelPreferenceApi.update).not.toHaveBeenCalled();
    await saveModelSetup(values, progress, vi.fn());
    expect(selfMaasProvidersApi.create).toHaveBeenCalledTimes(1);
    expect(selfMaasProvidersApi.update).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ apiKey: 'test-key' })
    );
  });

  it('reuses both writes if saving the default failed', async () => {
    const progress: SetupProgress = { providerKey: 'setup-1' };
    vi.mocked(runtimeModelPreferenceApi.update).mockRejectedValueOnce(new Error('offline'));
    await expect(saveModelSetup(values, progress, vi.fn())).rejects.toThrow('offline');
    await saveModelSetup(values, progress, vi.fn());
    expect(selfMaasCatalogApi.create).toHaveBeenCalledTimes(1);
    expect(selfMaasCatalogApi.update).toHaveBeenCalledWith('m1', expect.anything());
  });

  it('preserves an existing secret and stops after an account/context change', async () => {
    const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await expect(
      saveModelSetup(
        { ...values, apiKey: '' },
        { providerKey: 'setup-1', providerId: 'existing' },
        vi.fn(),
        current
      )
    ).rejects.toThrow('setup_context_changed');
    expect(selfMaasProvidersApi.update).toHaveBeenCalledWith('existing', {
      name: values.name,
      baseUrl: 'https://example.com/v1'
    });
    expect(selfMaasProvidersApi.testConnection).not.toHaveBeenCalled();
  });

  it('scopes dismissal to the account and workspace', () => {
    expect(setupStorageKey('u1', 't1')).not.toBe(setupStorageKey('u2', 't1'));
    expect(setupStorageKey('u1', 't1')).not.toBe(setupStorageKey('u1', 't2'));
  });
});
