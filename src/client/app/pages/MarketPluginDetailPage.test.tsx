import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginOfferDetail } from '@tlaic/shared/api';
import { pluginMarketApi } from '@tlaic/shared/api';
import { offerDetailToDisplay } from '@tlaic/shared/pluginMarket';
import MarketPluginDetailPage from './MarketPluginDetailPage';

const digest = `sha256:${'a'.repeat(64)}`;

const sharedMock = vi.hoisted(() => ({
  usePluginMarketOffer: vi.fn(),
  usePluginMarketOffers: vi.fn()
}));

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'authenticated',
      user: { name: 'Tester', tenantId: 'tenant-a' }
    }),
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

vi.mock('@tlaic/shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/api')>();
  return {
    ...actual,
    pluginMarketApi: {
      ...actual.pluginMarketApi,
      listEnterpriseCatalog: vi.fn().mockResolvedValue({ items: [], nextCursor: '' }),
      findEnterpriseCatalogEntry: vi.fn().mockResolvedValue({ found: false }),
      findStandardPackageRevision: vi.fn().mockResolvedValue({ found: false }),
      previewInstall: vi.fn(),
      installFromPlan: vi.fn(),
      getInstallationOperation: vi.fn()
    }
  };
});

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    usePluginMarketOffer: sharedMock.usePluginMarketOffer,
    usePluginMarketOffers: sharedMock.usePluginMarketOffers
  };
});

function offerDetail(): PluginOfferDetail {
  return {
    offer: {
      schemaVersion: 'plugin-offer.tlaic.io/v1',
      ref: { offerId: 'customer-lookup', revisionId: 'revision-1', digest },
      source: 'plugin',
      visibility: { scope: 'tenant', tenantId: 'tenant-a' },
      contract: 'harness.tool.v1',
      assemblyClass: 'execution_extension',
      display: {
        name: '客户查询',
        summary: '协作中查找客户资料。',
        providerName: 'Enterprise data',
        icon: '',
        abilities: ['read'],
        labels: { configuration: 'required', contract: 'harness.tool.v1', category: 'tool' }
      },
      interface: { protocol: 'mcp', interfaceSchemaDigest: digest, allowedOperations: ['read'] },
      binding: {
        bindingId: 'binding-1',
        authority: { kind: 'tenant', scopeId: 'tenant-a', grantId: 'grant-1' },
        resourceRef: 'resource-1',
        sourceRevisionId: 'source-1',
        sourceRevisionDigest: digest,
        configurationDigest: digest,
        permissionProfileRef: 'profile-1'
      },
      provider: {
        authorityKind: 'tenant',
        scopeId: 'tenant-a',
        id: 'provider-1',
        revisionId: 'provider-revision-1',
        revisionDigest: digest
      },
      contributions: [],
      dependencies: [{ offerId: 'platform-model', revisionId: 'revision-2', digest }]
    },
    availability: {
      offer: { offerId: 'customer-lookup', revisionId: 'revision-1', digest },
      status: 'available',
      sourceRevisionId: 'projection-1',
      sourceRevisionDigest: digest,
      observedAt: '2026-08-26T00:00:00Z',
      reasonCode: 'ready',
      observationDigest: digest
    },
    createdAt: '2026-08-26T00:00:00Z'
  };
}

function renderDetail(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <MarketPluginDetailPage />
          <LocationProbe />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

describe('MarketPluginDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({
      items: [],
      nextCursor: ''
    });
    vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry).mockResolvedValue({ found: false });
    vi.mocked(pluginMarketApi.findStandardPackageRevision).mockResolvedValue({ found: false });
    sharedMock.usePluginMarketOffers.mockReturnValue({
      data: { items: [], nextCursor: '' },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: offerDetail(),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
  });

  it('opens the exact enterprise source when another source has the same package key', async () => {
    const document = offerDetailToDisplay(offerDetail());
    document.product.sourceNamespace = 'partner';
    document.product.packageKey = 'same-key';
    document.product.name = 'Partner approved';
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry).mockResolvedValue({
      found: true,
      document
    });
    renderDetail('/market/plugin?id=same-key&sourceId=partner');
    await screen.findByText('Partner approved');
    expect(pluginMarketApi.findEnterpriseCatalogEntry).toHaveBeenCalledWith(
      'partner',
      'same-key',
      expect.any(AbortSignal)
    );
    expect(pluginMarketApi.listEnterpriseCatalog).not.toHaveBeenCalled();
  });

  it('opens an exact standard package revision instead of the newer catalog head', async () => {
    const document = offerDetailToDisplay(offerDetail());
    document.product.sourceNamespace = 'agent-plugins';
    document.product.packageKey = 'standard-skill';
    document.product.name = 'Standard skill v1';
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    vi.mocked(pluginMarketApi.findStandardPackageRevision).mockResolvedValue({
      found: true,
      document
    });
    renderDetail('/market/plugin?id=standard-skill&sourceId=agent-plugins&packageId=pkg-v1');
    await screen.findByText('Standard skill v1');
    expect(pluginMarketApi.findStandardPackageRevision).toHaveBeenCalledWith(
      'standard-skill',
      'pkg-v1',
      expect.any(AbortSignal)
    );
    expect(pluginMarketApi.findEnterpriseCatalogEntry).not.toHaveBeenCalled();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a plugin as a product page instead of a drawer', { timeout: 15000 }, () => {
    renderDetail(
      `/market/plugin?id=customer-lookup&revision=revision-1&digest=${encodeURIComponent(digest)}`
    );

    expect(screen.getByRole('heading', { name: '客户查询' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '客户查询' })).toBeTruthy();
    expect(screen.getByText('协作中查找客户资料。')).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '使用与来源' })).toBeNull();
    expect(screen.queryByText('远程服务')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '信息' }));
    expect(screen.getByText(/Enterprise data/)).toBeTruthy();
    expect(screen.getByText('远程服务')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '介绍' }));
    expect(screen.getByRole('tab', { name: '介绍' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /依赖/ })).toBeTruthy();
    expect(screen.getByLabelText('插件契约')).toBeTruthy();
    expect(screen.getAllByText('read').length).toBeGreaterThan(0);
    expect(screen.queryByText('读取内容')).toBeNull();
    expect(screen.queryByRole('button', { name: '复制 prompt' })).toBeNull();
    expect(screen.queryByText('复制调用指令')).toBeNull();
    expect(screen.getByRole('button', { name: '复制标识' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('这个插件如何帮助你')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /依赖/ }));
    expect(screen.getByRole('button', { name: '查看插件 依赖插件' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回插件集市' }));
    expect(screen.getByTestId('location').textContent).toBe('/market/plugins');
  });

  it('renders a live Agent catalog offer with its exact package source', () => {
    const detail = offerDetail();
    detail.offer.visibility = { scope: 'user', tenantId: 'tenant-a', userId: 'user-a' };
    delete detail.offer.binding;
    delete detail.offer.provider;
    detail.offer.runtimeProvider = {
      installationHandle: 'installation-1',
      projectionDigest: digest,
      componentKey: 'search-component',
      definitionRevisionDigest: digest,
      policyReceiptDigest: digest,
      pluginKey: 'search'
    };
    detail.offer.dependencies = [];
    detail.offer.contributions = [];
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: detail,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderDetail('/market/plugin?id=customer-lookup&revision=revision-1');

    expect(screen.getByRole('heading', { name: '客户查询' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /依赖/ }));
    expect(screen.getByText('不依赖其他插件')).toBeTruthy();
  });

  it('uses the current catalog even when the URL carries an old revision', () => {
    const detail = offerDetail();
    sharedMock.usePluginMarketOffers.mockReturnValue({
      data: {
        items: [
          {
            display: detail.offer.display,
            latestKnown: detail.offer.ref,
            source: detail.offer.source,
            contract: detail.offer.contract,
            assemblyClass: detail.offer.assemblyClass,
            availability: detail.availability,
            createdAt: detail.createdAt
          }
        ],
        nextCursor: ''
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderDetail('/market/plugin?id=customer-lookup&revision=outdated&digest=outdated');

    expect(screen.getByRole('heading', { name: '客户查询' })).toBeTruthy();
    expect(sharedMock.usePluginMarketOffer).toHaveBeenCalledWith(
      'tenant-a',
      detail.offer.ref,
      expect.objectContaining({ enabled: true })
    );
  });

  it('reads queued installation progress without claiming the service is bound', async () => {
    const document = offerDetailToDisplay(offerDetail());
    document.actions = [{ code: 'install', executable: true, blockers: [] }];
    document.release = { ...document.release!, releaseDigest: digest, catalogOnly: false };
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({ items: [document] });
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null
    });
    vi.mocked(pluginMarketApi.previewInstall).mockResolvedValue({
      planRef: 'plan-one',
      planDigest: digest,
      releaseDigest: digest,
      expiresAt: '2026-09-17T12:00:00Z',
      blockers: [],
      lockDigest: digest,
      dependencyLocks: []
    });
    vi.mocked(pluginMarketApi.installFromPlan).mockResolvedValue({
      operationHandle: 'runtime-operation',
      installationHandle: 'runtime-installation',
      planRef: 'plan-one',
      planDigest: digest,
      releaseDigest: digest,
      state: 'queued',
      currentStep: 'requested'
    });
    vi.mocked(pluginMarketApi.getInstallationOperation).mockResolvedValue({
      operationHandle: 'runtime-operation',
      installationHandle: 'runtime-installation',
      state: 'succeeded',
      executionState: 'succeeded',
      currentStep: 'succeeded',
      progress: 100,
      reused: false,
      retryable: false,
      attemptCount: 0,
      evidence: {},
      createdAt: '',
      updatedAt: ''
    });
    renderDetail('/market/plugin?id=customer-lookup');
    fireEvent.click(await screen.findByRole('button', { name: /安装/ }));
    expect(await screen.findByText('插件已安装，尚未激活。')).toBeTruthy();
    expect(pluginMarketApi.getInstallationOperation).toHaveBeenCalledWith(
      'runtime-operation',
      expect.any(AbortSignal)
    );
    expect(screen.getByRole('tab', { name: '介绍' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '能力与权限' })).toBeTruthy();
    expect(screen.queryByText('远程服务已绑定。')).toBeNull();
    expect(screen.queryByRole('form', { name: '绑定远程服务' })).toBeNull();
  });

  it('shows exact dependency revisions before submitting the install', async () => {
    const document = offerDetailToDisplay(offerDetail());
    document.actions = [{ code: 'install', executable: true, blockers: [] }];
    document.release = { ...document.release!, releaseDigest: digest, catalogOnly: false };
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({ items: [document] });
    sharedMock.usePluginMarketOffer.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null
    });
    vi.mocked(pluginMarketApi.previewInstall).mockResolvedValue({
      planRef: 'plan-dependency',
      planDigest: digest,
      releaseDigest: digest,
      expiresAt: '2026-09-17T12:00:00Z',
      blockers: [],
      lockDigest: digest,
      dependencyLocks: [
        {
          kind: 'plugin',
          sourceNamespace: 'community',
          key: 'community.dependency',
          version: '1.0.0',
          revision: digest,
          admissionDigest: digest,
          listingRevision: 2,
          installOrder: 1
        }
      ]
    });
    vi.mocked(pluginMarketApi.installFromPlan).mockClear();
    renderDetail('/market/plugin?id=customer-lookup');
    fireEvent.click(await screen.findByRole('button', { name: /安装/ }));
    expect((await screen.findAllByText('确认依赖修订')).length).toBeGreaterThan(0);
    expect(screen.getByText(/community\/community.dependency/)).toBeTruthy();
    expect(screen.getByText(/第 1 步/)).toBeTruthy();
    expect(pluginMarketApi.installFromPlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(pluginMarketApi.installFromPlan).not.toHaveBeenCalled();
  });
});
