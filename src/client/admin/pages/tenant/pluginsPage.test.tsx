import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PluginsPage from './PluginsPage';
import { markSessionAbsent, markSessionPresent, setActiveTenantScope } from '@keeco/shared/api';

vi.mock('@keeco/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/auth')>()),
  useCan: () => true
}));

const digest = 'sha256:' + 'a'.repeat(64);
const fetchMock = vi.fn();

describe('PluginsPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setActiveTenantScope('tenant-a');
    fetchMock.mockImplementation((raw: string) => {
      const url = new URL(String(raw), 'http://localhost');
      if (url.pathname.endsWith('/plugin-market/installable')) {
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                name: '联网搜索',
                releaseHandle: 'release-search-1',
                packageKey: 'search',
                description: ''
              }
            ]
          })
        );
      }
      if (url.pathname.endsWith('/plugin-market/packages')) {
        return Promise.resolve(jsonResponse({ data: [] }));
      }
      if (url.pathname.endsWith('/plugin-market/installations')) {
        return Promise.resolve(
          jsonResponse({
            operationHandle: 'operation-install-1',
            installationHandle: 'installation-search-1',
            releaseHandle: 'release-search-1',
            scope: { kind: 'tenant', tenantHandle: 'tenant-a' },
            state: 'succeeded',
            currentStep: 'succeeded',
            progress: 100,
            reused: false,
            retryable: false,
            attemptCount: 1,
            evidence: {},
            createdAt: '2026-08-26T00:00:00Z',
            updatedAt: '2026-08-26T00:00:00Z'
          })
        );
      }
      if (url.pathname.endsWith('/plugin-market/catalog')) {
        return Promise.resolve(jsonResponse({ items: [] }));
      }
      if (url.pathname.endsWith('/plugin-market/remote-deployments')) {
        return Promise.resolve(jsonResponse({ items: [] }));
      }
      if (url.pathname.endsWith('/plugin-market/community/search')) {
        return Promise.resolve(jsonResponse({ items: [], sourceStatus: 'unconfigured' }));
      }
      if (url.pathname.endsWith('/offers/detail')) {
        return Promise.resolve(
          jsonResponse({
            offer: {
              schemaVersion: 'plugin-market/v1',
              ref: { offerId: 'tool-weather', revisionId: 'revision-7', digest },
              source: 'plugin',
              visibility: { scope: 'tenant', tenantId: 'tenant-a' },
              contract: 'harness.tool.v1',
              assemblyClass: 'execution_extension',
              display: {
                name: 'Weather ledger',
                summary: 'Weather evidence',
                providerName: 'Climate Works',
                icon: '',
                abilities: ['forecast'],
                labels: {}
              },
              interface: { interfaceSchemaDigest: digest, allowedOperations: ['forecast'] },
              binding: {
                bindingId: 'weather',
                authority: { kind: 'plugin', scopeId: 'tenant-a', grantId: 'grant-1' },
                resourceRef: 'weather',
                sourceRevisionId: 'revision-7',
                sourceRevisionDigest: digest,
                configurationDigest: digest,
                permissionProfileRef: 'weather-read'
              },
              provider: {
                authorityKind: 'plugin',
                scopeId: 'tenant-a',
                id: 'weather',
                revisionId: 'revision-7',
                revisionDigest: digest
              },
              contributions: [],
              dependencies: [{ offerId: 'network-read', revisionId: 'revision-2', digest }]
            },
            createdAt: '2026-08-26T00:00:00Z'
          })
        );
      }
      return Promise.resolve(
        jsonResponse({
          items: [
            {
              display: {
                name: 'Weather ledger',
                summary: 'Weather evidence',
                providerName: 'Climate Works',
                icon: '',
                abilities: ['forecast'],
                labels: {}
              },
              latestKnown: { offerId: 'tool-weather', revisionId: 'revision-7', digest },
              source: 'plugin',
              contract: 'harness.tool.v1',
              assemblyClass: 'execution_extension',
              availability: {
                offer: { offerId: 'tool-weather', revisionId: 'revision-7', digest },
                status: 'degraded',
                sourceRevisionId: 'projection-1',
                sourceRevisionDigest: digest,
                observedAt: '2026-08-26T00:00:00Z',
                reasonCode: 'lease_expiring',
                observationDigest: digest
              },
              createdAt: '2026-08-26T00:00:00Z'
            }
          ],
          nextCursor: ''
        })
      );
    });
  });

  afterEach(() => {
    cleanup();
    fetchMock.mockReset();
    markSessionAbsent();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  });

  it('keeps degraded offers inspectable without presenting discovery as selection', async () => {
    renderPage();
    expect(screen.getByRole('tab', { name: '插件目录' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(screen.queryByRole('button', { name: '安装到当前租户' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '能力合同' }));
    expect(await screen.findByText('Weather ledger')).toBeTruthy();
    expect(screen.getByText('状态异常')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /选择/ })).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: '查看详情' })[0]);
    await waitFor(() => expect(screen.getByText('network-read')).toBeTruthy());
    expect(screen.getByText('装配时机')).toBeTruthy();
    expect(screen.queryByText(digest)).toBeNull();
    expect(screen.queryByText('技术信息')).toBeNull();
  });

  it('stores only safe catalog filters in the URL and sends them to the server', async () => {
    const storedBefore = { ...window.localStorage };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: '能力合同' }));
    await screen.findByText('Weather ledger');
    fireEvent.change(screen.getByPlaceholderText('搜索名称、用途、提供方或合同'), {
      target: { value: 'weather' }
    });
    expect(screen.getByText('Weather ledger')).toBeTruthy();
    expect({ ...window.localStorage }).toEqual(storedBefore);
    const offerCall = fetchMock.mock.calls.find(([raw]) =>
      new URL(String(raw), 'http://localhost').pathname.endsWith('/plugin-market/offers')
    );
    expect(offerCall).toBeTruthy();
    const url = new URL(String(offerCall?.[0]), 'http://localhost');
    expect(url.pathname).toBe('/api/v1/plugin-market/offers');
    expect(url.searchParams.get('tenantId')).toBe('tenant-a');
  });

  it('installs an admitted release through the separate Package lifecycle', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: '已安装' }));
    await screen.findByText('当前租户还没有安装插件');
    fireEvent.click(screen.getByRole('button', { name: '添加插件' }));
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: '选择插件' }));
    fireEvent.click(await screen.findByText('联网搜索'));
    fireEvent.click(screen.getByRole('button', { name: '安装到当前租户' }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([raw]) =>
          new URL(String(raw), 'http://localhost').pathname.endsWith('/plugin-market/installations')
        )
      ).toBe(true);
    });
    const installCall = fetchMock.mock.calls.find(([raw]) =>
      new URL(String(raw), 'http://localhost').pathname.endsWith('/plugin-market/installations')
    ) as [string, RequestInit] | undefined;
    expect(installCall).toBeTruthy();
    expect(JSON.parse(String(installCall?.[1].body))).toEqual({
      releaseHandle: 'release-search-1',
      scope: { kind: 'tenant' }
    });
    expect(new Headers(installCall?.[1].headers).get('Idempotency-Key')).toMatch(
      /^plugin-install:/
    );
  });
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } }
  });
  return render(
    <MemoryRouter initialEntries={['/tenant/plugin-market?tid=tenant-a']}>
      <QueryClientProvider client={queryClient}>
        <AntApp>
          <PluginsPage />
        </AntApp>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}
