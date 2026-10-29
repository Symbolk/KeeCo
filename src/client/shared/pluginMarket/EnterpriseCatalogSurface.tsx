import { isUserFacingPlugin, isLingjiPlugin } from './pluginCapabilities';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { assetSearchText } from '@keeco/contracts';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Select as AntSelect, Modal, Tabs } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import { createClientIdempotencyKey } from '../api/idempotency';
import { pluginMarketApi, type PluginHubIntent } from '../api/pluginMarket';
import { queryKeys } from '../hooks/queryKeys';
import { CatalogBrowseControls } from '@keeco/components/basic/CatalogBrowseControls';
import { CatalogViewControls } from '@keeco/components/basic/CatalogViewControls';
import { BundleImportForm } from './BundleImportForm';
import { CommunityProductList } from './CommunityVisual';
import { catalogItemToDisplay, type PluginDisplayDocument } from './display';
import { PluginProductDetail } from './PluginProductDetail';
import { PluginOnlineConfiguration } from './PluginOnlineConfiguration';

type CatalogProps = {
  tenantId: string;
  canManage?: boolean;
  mode?: 'browse' | 'governance' | 'sources';
  onOpen?: (document: PluginDisplayDocument) => void;
  browse?: {
    search: string;
    source: string;
    sort: 'default' | 'recent' | 'name';
    layout: 'list' | 'grid';
    view?: 'catalog' | 'installed';
  };
  onBrowseChange?: (browse: NonNullable<CatalogProps['browse']>) => void;
};

export function isInstalledPlugin(document: PluginDisplayDocument): boolean {
  return [
    'installed',
    'installed_disabled',
    'installed_enabled',
    'active',
    'activating',
    'releasing',
    'failed',
    'disabled',
    'inactive',
    'bound'
  ].includes(document.context.installation ?? '');
}

export function EnterpriseCatalogSurface(props: CatalogProps) {
  useInterfaceLanguage();
  return <EnterpriseCatalog key={props.tenantId} {...props} />;
}

function EnterpriseCatalog({
  tenantId,
  canManage = false,
  mode = 'governance',
  onOpen,
  browse,
  onBrowseChange
}: CatalogProps) {
  useInterfaceLanguage();
  const showGovernance = mode !== 'browse';
  const showCatalog = mode !== 'sources';
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [localBrowse, setLocalBrowse] = useState<NonNullable<CatalogProps['browse']>>({
    search: '',
    source: 'all',
    sort: 'default',
    layout: 'list',
    view: mode === 'browse' ? 'installed' : 'catalog'
  });
  const activeBrowse = browse ?? localBrowse;
  const {
    search: catalogSearch,
    source: catalogSource,
    sort: catalogSort,
    layout: selectedLayout
  } = activeBrowse;
  const settings = useSettingsLayout();
  const catalogLayout = settings ? 'list' : selectedLayout;
  const updateBrowse = (patch: Partial<typeof activeBrowse>) => {
    const next = { ...activeBrowse, ...patch };
    if (onBrowseChange) onBrowseChange(next);
    else setLocalBrowse(next);
  };
  const [communityQuery, setCommunityQuery] = useState('');
  const [sourceId, setSourceId] = useState('all');
  const [selected, setSelected] = useState<PluginDisplayDocument | null>(null);
  const [selectedFromCatalog, setSelectedFromCatalog] = useState(false);
  const [handoff, setHandoff] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return query.has('sourceId') && query.has('releaseId') && query.has('digest')
      ? window.location.href
      : '';
  });
  const [hubIntent, setHubIntent] = useState<PluginHubIntent | null>(null);
  const [hubError, setHubError] = useState('');
  const importController = useRef<AbortController | null>(null);
  const importKeys = useRef(new Map<string, string>());
  useEffect(() => () => importController.current?.abort(), []);
  const catalogQuery = useInfiniteQuery({
    queryKey: [...queryKeys.pluginMarket.catalog(tenantId), 'pages'],
    initialPageParam: '',
    queryFn: ({ signal, pageParam }) =>
      pluginMarketApi.listEnterpriseCatalog({ cursor: pageParam || undefined }, signal),
    getNextPageParam: (page) => page.nextCursor || undefined,
    enabled: showCatalog && Boolean(tenantId)
  });
  const offersQuery = useQuery({
    queryKey: queryKeys.pluginMarket.offers(tenantId, { pageSize: 200 }, ''),
    queryFn: ({ signal }) => pluginMarketApi.listOffers({ pageSize: 200 }, signal),
    enabled: showGovernance && showCatalog && Boolean(tenantId) && catalogQuery.isError
  });
  const communitySearch = useInfiniteQuery({
    queryKey: [...queryKeys.pluginMarket.community(tenantId, communityQuery), 'pages', sourceId],
    initialPageParam: '',
    queryFn: ({ signal, pageParam }) =>
      pluginMarketApi.searchCommunity(communityQuery, signal, pageParam || undefined, sourceId),
    getNextPageParam: (page) => page.nextCursor || undefined,
    enabled: showGovernance && Boolean(tenantId)
  });
  const sourcePolicies = useQuery({
    queryKey: queryKeys.pluginMarket.sources(tenantId),
    queryFn: ({ signal }) => pluginMarketApi.listPluginSources(signal),
    enabled: showGovernance && Boolean(tenantId) && canManage
  });
  const localEntryLookup = useQuery({
    queryKey: queryKeys.pluginMarket.catalogEntry(
      tenantId,
      selected?.product.sourceNamespace ?? '',
      selected?.product.packageKey ?? ''
    ),
    queryFn: ({ signal }) =>
      pluginMarketApi.findEnterpriseCatalogEntry(
        selected!.product.sourceNamespace,
        selected!.product.packageKey,
        signal
      ),
    enabled: Boolean(tenantId && selected)
  });
  const updateSourcePolicy = useMutation({
    mutationFn: (request: { sourceId: string; enabled: boolean; expectedRevision: number }) =>
      pluginMarketApi.putPluginSourcePolicy(request),
    onSuccess: () => {
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginMarket.sources(tenantId) });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pluginMarket.community(tenantId, communityQuery)
      });
    }
  });
  const importRelease = useMutation({
    mutationFn: async (intent: { sourceId: string; releaseId: string; expectedDigest: string }) => {
      const identity = JSON.stringify([intent.sourceId, intent.releaseId, intent.expectedDigest]);
      let key = importKeys.current.get(identity);
      if (!key) {
        key = createClientIdempotencyKey('community-import');
        importKeys.current.set(identity, key);
      }
      const controller = new AbortController();
      importController.current = controller;
      try {
        return await pluginMarketApi.importRelease(
          { ...intent, admit: true },
          key,
          controller.signal
        );
      } finally {
        if (importController.current === controller) importController.current = null;
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginMarket.catalog(tenantId) });
      if (selected) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.pluginMarket.catalogEntry(
            tenantId,
            selected.product.sourceNamespace,
            selected.product.packageKey
          )
        });
      }
    }
  });
  const documents = (
    catalogQuery.data?.pages.flatMap((page) => page.items) ??
    (offersQuery.data?.items ?? []).map((item) => catalogItemToDisplay(item))
  ).filter((document) => document?.product?.packageKey);
  const visibleDocuments = documents
    .filter((document) => {
      if (mode === 'browse' && !isUserFacingPlugin(document)) return false;
      if (activeBrowse.view === 'installed' && !isInstalledPlugin(document)) return false;
      if (
        catalogSource === 'lingji'
          ? !isLingjiPlugin(document)
          : catalogSource !== 'all' && document.product.distributionSource !== catalogSource
      )
        return false;
      const query = catalogSearch.trim().toLocaleLowerCase();
      return (
        !query ||
        [
          assetSearchText(document.product),
          document.product.publisher,
          ...document.product.sceneTags
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query)
      );
    })
    .sort((left, right) =>
      catalogSort === 'name'
        ? assetDisplayView(left.product).name.localeCompare(assetDisplayView(right.product).name)
        : catalogSort === 'recent'
          ? (right.release?.publishedAt ?? '').localeCompare(left.release?.publishedAt ?? '')
          : 0
    );
  const communityDocuments = communitySearch.data?.pages.flatMap((page) => page.items) ?? [];
  const sourceStatus = communitySearch.data?.pages[0]?.sourceStatus;
  const failedSources = Array.from(
    new Set(
      communitySearch.data?.pages.flatMap(
        (page) =>
          page.sourceResults
            ?.filter((source) => source.status === 'unavailable')
            .map((source) => source.sourceId) ?? []
      ) ?? []
    )
  );
  const sourceOptions = Array.from(
    new Set(['all', sourceId, ...(communitySearch.data?.pages[0]?.sources ?? [])])
  );
  const localEntry = localEntryLookup.data?.document;
  const selectedImported = Boolean(
    selected?.release &&
    localEntry?.product.sourceNamespace === selected.product.sourceNamespace &&
    localEntry.product.packageKey === selected.product.packageKey &&
    localEntry.release?.releaseDigest === selected.release.releaseDigest
  );
  const scanCatalog =
    mode === 'browse' &&
    (activeBrowse.view === 'installed' ||
      Boolean(catalogSearch.trim()) ||
      catalogSource !== 'all' ||
      catalogSort !== 'default');
  useEffect(() => {
    if (
      scanCatalog &&
      catalogQuery.hasNextPage &&
      !catalogQuery.isFetching &&
      !catalogQuery.isError
    ) {
      void catalogQuery.fetchNextPage();
    }
  }, [
    scanCatalog,
    catalogQuery.hasNextPage,
    catalogQuery.isFetching,
    catalogQuery.isError,
    catalogQuery.fetchNextPage
  ]);
  const loading =
    catalogQuery.isLoading ||
    (showGovernance && catalogQuery.isError && offersQuery.isLoading) ||
    (scanCatalog &&
      visibleDocuments.length === 0 &&
      Boolean(catalogQuery.hasNextPage) &&
      !catalogQuery.isFetchNextPageError);
  const error =
    catalogQuery.isError &&
    !catalogQuery.isFetchNextPageError &&
    (!showGovernance || offersQuery.isError)
      ? interfaceCopy(mode === 'browse' ? '插件目录暂时不可用' : '企业目录暂时不可用')
      : null;

  async function resolveHandoff() {
    if (importRelease.isPending) return;
    setHubIntent(null);
    setHubError('');
    importRelease.reset();
    try {
      const url = new URL(handoff);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
        throw new Error();
      const intent = await pluginMarketApi.resolveHubIntent({
        sourceId: url.searchParams.get('sourceId') || '',
        releaseId: url.searchParams.get('releaseId') || '',
        digest: url.searchParams.get('digest') || ''
      });
      setHubIntent(intent);
    } catch {
      setHubError(interfaceCopy('交接链接无效或发行暂时不可用，请从社区重新获取链接。'));
    }
  }

  return (
    <div className="lk-plugin">
      {showGovernance && canManage && (
        <BundleImportForm
          onImported={() => {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.pluginMarket.catalog(tenantId)
            });
          }}
        />
      )}
      {showCatalog && (
        <>
          {mode === 'browse' && (
            <Tabs
              activeKey={activeBrowse.view ?? 'catalog'}
              onChange={(view) =>
                updateBrowse({ view: view === 'installed' ? 'installed' : 'catalog' })
              }
              items={[
                { key: 'installed', label: interfaceCopy('已安装') },
                { key: 'catalog', label: interfaceCopy('浏览') }
              ]}
            />
          )}
          <CatalogBrowseControls
            presentation={mode === 'browse' ? 'compact' : undefined}
            searchLabel={interfaceCopy('搜索插件')}
            searchPlaceholder={interfaceCopy('搜索插件')}
            searchValue={catalogSearch}
            onSearchChange={(search) => updateBrowse({ search })}
            filterLabel={interfaceCopy('插件来源')}
            options={[
              { value: 'all', label: interfaceCopy('全部') },
              { value: 'lingji', label: interfaceCopy('灵玑专区') },
              { value: 'bundled', label: interfaceCopy('官方') },
              { value: 'enterprise', label: interfaceCopy('企业') },
              { value: 'community', label: interfaceCopy('社区') }
            ]}
            value={catalogSource}
            onFilterChange={(source) => updateBrowse({ source })}
            searchActions={
              <CatalogViewControls
                compact={mode === 'browse'}
                allowLayoutChange={!settings}
                label={interfaceCopy('插件目录')}
                sort={catalogSort}
                sortOptions={[
                  { value: 'default', label: interfaceCopy('默认排序') },
                  { value: 'recent', label: interfaceCopy('最近更新') },
                  { value: 'name', label: interfaceCopy('名称排序') }
                ]}
                onSortChange={(sort) => updateBrowse({ sort })}
                layout={catalogLayout}
                onLayoutChange={(layout) => updateBrowse({ layout })}
              />
            }
          />
          {!(catalogQuery.isFetchNextPageError && visibleDocuments.length === 0) && (
            <CommunityProductList
              groupByCapability={
                mode === 'browse' &&
                catalogSort === 'default' &&
                catalogSource === 'all' &&
                !catalogSearch.trim() &&
                activeBrowse.view !== 'installed'
              }
              documents={visibleDocuments}
              loading={loading}
              error={error}
              emptyTitle={
                activeBrowse.view === 'installed'
                  ? interfaceCopy('暂无匹配的已安装插件')
                  : interfaceCopy('暂无匹配的插件')
              }
              emptyDetail={
                catalogSearch || catalogSource !== 'all'
                  ? interfaceCopy('试试调整搜索或来源。')
                  : ''
              }
              layout={catalogLayout}
              onRetry={() => {
                void catalogQuery.refetch();
                if (showGovernance) void offersQuery.refetch();
              }}
              onOpen={
                onOpen ??
                ((document) => {
                  setSelectedFromCatalog(true);
                  setSelected(document);
                })
              }
            />
          )}
          {catalogQuery.isFetchNextPageError && (
            <div role="alert" className="lk-status">
              <p>{interfaceCopy('部分插件尚未读取')}</p>
              <ControlButton
                htmlType="button"
                disabled={catalogQuery.isFetchingNextPage}
                onClick={() => void catalogQuery.fetchNextPage()}
              >
                {interfaceCopy('重试')}
              </ControlButton>
            </div>
          )}
          {catalogQuery.hasNextPage && !catalogQuery.isFetchNextPageError && (
            <ControlButton
              htmlType="button"
              disabled={catalogQuery.isFetchingNextPage}
              onClick={() => void catalogQuery.fetchNextPage()}
            >
              {catalogQuery.isFetchingNextPage
                ? interfaceCopy('正在加载')
                : interfaceCopy('加载更多')}
            </ControlButton>
          )}
        </>
      )}
      {showGovernance && (
        <>
          <section className="lk-community-search" aria-label={interfaceCopy('搜索社区')}>
            <h2>{interfaceCopy('搜索社区')}</h2>
            <p>{interfaceCopy('社区结果不会写入企业目录，引入后才会出现在上方。')}</p>
            {canManage && sourcePolicies.data && sourcePolicies.data.items.length > 0 && (
              <div className="lk-source-policies" aria-label={interfaceCopy('企业插件来源策略')}>
                {sourcePolicies.data.items.map((policy) => (
                  <div key={policy.sourceId}>
                    <span>{policy.sourceId}</span>
                    <span>
                      {policy.enabled ? interfaceCopy('已开放') : interfaceCopy('未开放')}
                    </span>
                    <ControlButton
                      htmlType="button"
                      disabled={updateSourcePolicy.isPending}
                      onClick={() =>
                        updateSourcePolicy.mutate({
                          sourceId: policy.sourceId,
                          enabled: !policy.enabled,
                          expectedRevision: policy.revision
                        })
                      }
                    >
                      {policy.enabled ? interfaceCopy('停用来源') : interfaceCopy('开放来源')}
                    </ControlButton>
                  </div>
                ))}
              </div>
            )}
            {updateSourcePolicy.isError && (
              <p role="alert">{interfaceCopy('来源策略已变化，请刷新后重试。')}</p>
            )}
            {sourceOptions.length > 1 && (
              <label className="lk-source-picker">
                {interfaceCopy('插件来源')}
                <AntSelect
                  aria-label={interfaceCopy('插件来源')}
                  value={String(sourceId)}
                  onChange={(selectedValue) => {
                    setSourceId(selectedValue);
                    setSelected(null);
                  }}
                  options={[
                    ...sourceOptions.map((option) => ({
                      value: String(option),
                      label: <>{option === 'all' ? interfaceCopy('全部已开放来源') : option}</>
                    }))
                  ]}
                />
              </label>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setCommunityQuery(searchInput.trim());
              }}
            >
              <label>
                <span className="sr-only">{interfaceCopy('社区搜索词')}</span>
                <UnifiedSearchInput
                  type="search"
                  value={searchInput}
                  placeholder={interfaceCopy('搜索社区插件')}
                  onChange={(value) => setSearchInput(value)}
                />
              </label>
              <ControlButton htmlType="submit">{interfaceCopy('搜索')}</ControlButton>
            </form>
            {sourceStatus === 'unconfigured' && (
              <p>{interfaceCopy('当前插件来源尚未配置，企业目录可独立使用。')}</p>
            )}
            {sourceStatus === 'disabled' && (
              <p>{interfaceCopy('当前插件来源尚未对本企业开放。')}</p>
            )}
            {(sourceStatus === 'unavailable' || communitySearch.isError) && (
              <p role="status">{interfaceCopy('社区搜索暂时不可用。')}</p>
            )}
            {failedSources.length > 0 && communityDocuments.length > 0 && (
              <p role="status">
                {interfaceCopy('部分来源暂时不可用：')}
                {failedSources.join('、')}
                {interfaceCopy('。已显示其他来源的结果。')}
              </p>
            )}
            {(sourceStatus === 'ok' ||
              sourceStatus === 'partial' ||
              communityDocuments.length > 0) && (
              <CommunityProductList
                documents={communityDocuments}
                loading={communitySearch.isLoading}
                onOpen={(document) => {
                  if (importRelease.isPending) return;
                  importRelease.reset();
                  setSelectedFromCatalog(false);
                  setSelected(document);
                }}
              />
            )}
            {communitySearch.hasNextPage && (
              <ControlButton
                htmlType="button"
                disabled={communitySearch.isFetchingNextPage}
                onClick={() => void communitySearch.fetchNextPage()}
              >
                {interfaceCopy('更多社区结果')}
              </ControlButton>
            )}
          </section>
          <section className="lk-community-search" aria-label={interfaceCopy('社区交接')}>
            <h2>{interfaceCopy('从社区交接')}</h2>
            <p>{interfaceCopy('粘贴社区交接链接，核对后引入企业目录。')}</p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void resolveHandoff();
              }}
            >
              <label>
                <span className="sr-only">{interfaceCopy('社区交接链接')}</span>
                <TextInput
                  type="url"
                  required
                  value={handoff}
                  placeholder={interfaceCopy('粘贴社区交接链接')}
                  onChange={(event) => setHandoff(event.target.value)}
                />
              </label>
              <ControlButton htmlType="submit" disabled={importRelease.isPending}>
                {interfaceCopy('核对发行')}
              </ControlButton>
            </form>
            {hubError && <p role="status">{hubError}</p>}
            {hubIntent && (
              <div>
                <p>
                  {hubIntent.releaseId} ·{' '}
                  {hubIntent.sourceStatus === 'ok'
                    ? interfaceCopy('发行已核对')
                    : interfaceCopy('来源未配置或发行不可用')}
                </p>
                <ControlButton
                  htmlType="button"
                  disabled={
                    hubIntent.sourceStatus !== 'ok' ||
                    importRelease.isPending ||
                    importRelease.isSuccess
                  }
                  onClick={() => importRelease.mutate(hubIntent)}
                >
                  {interfaceCopy('引入企业市场')}
                </ControlButton>
              </div>
            )}
          </section>
        </>
      )}
      {importRelease.isPending && !selected && (
        <p role="status">
          {interfaceCopy('正在下载并校验社区签名包…')}{' '}
          <ControlButton htmlType="button" onClick={() => importController.current?.abort()}>
            {interfaceCopy('取消请求')}
          </ControlButton>
        </p>
      )}
      {importRelease.isError && (
        <p role="alert">{interfaceCopy('引入失败，请确认目录管理权限并重新核对发行。')}</p>
      )}
      {importRelease.isSuccess && (
        <p role="status">{interfaceCopy('已引入企业目录，可从企业插件详情预检安装。')}</p>
      )}
      <Modal
        open={Boolean(selected)}
        title={selectedFromCatalog ? interfaceCopy('插件详情') : interfaceCopy('社区插件详情')}
        footer={null}
        overlaySize="wide"
        onCancel={() => setSelected(null)}
        destroyOnHidden
      >
        {selected && (
          <div className="lk-plugin">
            <PluginProductDetail
              documentationFiles={
                selectedFromCatalog ? localEntryLookup.data?.documentationFiles : undefined
              }
              document={{
                ...(selectedFromCatalog ? (localEntry ?? selected) : selected),
                actions: selected.actions
                  .filter((action) => !selectedFromCatalog && action.code === 'import')
                  .map((action) => ({
                    ...action,
                    executable:
                      action.executable &&
                      !(
                        action.code === 'import' &&
                        (importRelease.isPending ||
                          importRelease.isSuccess ||
                          Boolean(localEntry) ||
                          localEntryLookup.isLoading ||
                          localEntryLookup.isError)
                      )
                  }))
              }}
              onAction={(code) => {
                if (
                  code === 'import' &&
                  selected.release &&
                  !importRelease.isPending &&
                  !importRelease.isSuccess &&
                  !localEntry &&
                  !localEntryLookup.isLoading &&
                  !localEntryLookup.isError
                ) {
                  importRelease.mutate({
                    sourceId: selected.release.sourceNamespace,
                    releaseId: selected.release.releaseId,
                    expectedDigest: selected.release.releaseDigest
                  });
                }
              }}
            >
              {localEntryLookup.isLoading && (
                <p role="status">{interfaceCopy('正在核对企业目录…')}</p>
              )}
              {localEntryLookup.isError && (
                <p role="alert">{interfaceCopy('企业目录状态暂时无法核对，请稍后重试。')}</p>
              )}
              {!selectedFromCatalog && localEntry && (
                <p role="status">
                  {interfaceCopy('企业目录')}
                  {localEntry.context.admission === 'admitted'
                    ? interfaceCopy('已批准版本')
                    : interfaceCopy('已有版本')}{' '}
                  {localEntry.release?.version ?? interfaceCopy('待准入')}。
                  {onOpen && (
                    <ControlButton
                      htmlType="button"
                      onClick={() => {
                        setSelected(null);
                        onOpen(localEntry);
                      }}
                    >
                      {interfaceCopy('查看企业条目')}
                    </ControlButton>
                  )}
                </p>
              )}
              {canManage &&
                selectedFromCatalog &&
                localEntryLookup.data?.onlineConfigurationKey && (
                  <PluginOnlineConfiguration
                    configurationKey={localEntryLookup.data.onlineConfigurationKey}
                    tenantId={tenantId}
                  />
                )}
              {!selectedFromCatalog && localEntry && selected.release && !selectedImported && (
                <p>
                  {interfaceCopy('社区版本 ')}
                  {selected.release.version}{' '}
                  {interfaceCopy('与企业目录当前版本不同；如需更新，请在企业条目中核对后申请。')}
                </p>
              )}
              {!selectedFromCatalog && importRelease.isPending && (
                <p role="status">
                  {interfaceCopy('正在下载并校验社区签名包…')}{' '}
                  <ControlButton
                    htmlType="button"
                    onClick={() => importController.current?.abort()}
                  >
                    {interfaceCopy('取消请求')}
                  </ControlButton>
                </p>
              )}
              {!selectedFromCatalog && (importRelease.isSuccess || selectedImported) && (
                <p role="status">{interfaceCopy('已引入企业目录。')}</p>
              )}
              {!selectedFromCatalog && importRelease.isError && (
                <p role="alert">{interfaceCopy('引入失败，请确认企业目录管理权限。')}</p>
              )}
            </PluginProductDetail>
          </div>
        )}
      </Modal>
    </div>
  );
}
