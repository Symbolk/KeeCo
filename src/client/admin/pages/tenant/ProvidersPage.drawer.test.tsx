import { ConfigProvider } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderView } from '@tlaic/shared/api';
import { ModelListCheckModal } from './ProvidersPage';

const provider: ProviderView = {
  id: 'Provider1234',
  tenantId: 'Tenant1234',
  providerKey: 'sophnet',
  name: 'SophNet',
  baseUrl: 'https://api.sophnet.com',
  rpmLimit: 0,
  tpmLimit: 0,
  status: 'active',
  hasCredential: true,
  credentialStatus: 'ok'
};

describe('provider model list drawer', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts with the full-height model picker and omits the introductory summary', () => {
    render(
      <ConfigProvider>
        <ModelListCheckModal
          provider={provider}
          result={{
            data: [{ id: 'glm-5', displayName: 'GLM-5' }],
            pagination: {
              pageSize: 100,
              total: 1,
              pagesFetched: 1,
              modelsFetched: 1,
              hasMore: false,
              truncated: false
            }
          }}
          loading={false}
          error={null}
          search=""
          configuredModelIDs={new Set()}
          onCheck={async () => undefined}
          onSearchChange={vi.fn()}
          onAddModel={vi.fn()}
          onViewModel={vi.fn()}
          onClose={vi.fn()}
        />
      </ConfigProvider>
    );

    expect(screen.queryByText('这里只读取供应商模型列表')).toBeNull();
    expect(screen.getByText('选择模型')).toBeTruthy();
    expect(document.querySelector('.provider-model-check-drawer-body')).toBeTruthy();
    expect(document.querySelector('.provider-model-picker')).toBeTruthy();
  });
});
