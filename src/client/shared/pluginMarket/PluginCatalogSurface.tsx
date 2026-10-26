import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { AssetIdentifier } from '@keeco/components/basic/AssetIdentifier';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { assetSearchText, localizedAsset } from '@keeco/contracts';
import { i18n } from '../i18n';
import { useTranslation } from 'react-i18next';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Skeleton,
  Space,
  Typography
} from '@keeco/components/basic';
import {
  ArrowRight,
  CheckCircle2,
  CircleHelp,
  LayoutGrid,
  List,
  TriangleAlert,
  XCircle
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  pluginMarketApi,
  pluginMarketFailure,
  type ExactOfferRef,
  type PluginAssemblyClass,
  type PluginAvailability,
  type PluginCatalogFilters,
  type PluginCatalogItem,
  type PluginCatalogPage,
  type PluginOfferContract,
  type PluginOfferRevision,
  type PluginOfferSource
} from '../api';
import { queryKeys } from '../hooks';
import { CatalogItem } from '@keeco/components/advanced/CatalogItem';
import { PluginContractFilter, pluginContractSearchText } from './PluginContractFilter';
import { PluginStatus, pluginCategoryName } from './PluginVisual';
import './pluginCatalogSurface.css';

const { Paragraph, Text } = Typography;

const availabilityValues: PluginAvailability[] = [
  'available',
  'degraded',
  'unavailable',
  'unknown'
];

export type PluginCatalogSurfaceMode = 'library' | 'governance';

export interface PluginCatalogSurfaceProps {
  tenantId: string;
  mode: PluginCatalogSurfaceMode;
  onOpenDetail?: (item: PluginCatalogItem) => void;
}

export function PluginCatalogSurface({ tenantId, mode, onOpenDetail }: PluginCatalogSurfaceProps) {
  const interfaceLanguage = useInterfaceLanguage();
  useTranslation();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<ExactOfferRef>();
  const settings = useSettingsLayout();
  const [selectedLayout, setLayout] = useState<'list' | 'grid'>('list');
  const layout = settings ? 'list' : selectedLayout;
  const searchKey = mode === 'library' ? 'keyword' : 'q';
  const selectedCategory = params.get('category')?.trim() ?? '';
  const selectedContract = params.get('contract')?.trim() ?? '';
  const filters = useMemo<PluginCatalogFilters>(
    () => ({
      contract: (selectedContract || undefined) as PluginOfferContract | undefined,
      availability:
        mode === 'governance'
          ? enumValue(params.get('availability'), availabilityValues)
          : undefined,
      pageSize: 24
    }),
    [mode, params, selectedContract]
  );
  const filterScope = JSON.stringify(filters);
  const [pagination, setPagination] = useState({ scope: '', cursor: '', history: [] as string[] });
  const cursor = pagination.scope === filterScope ? pagination.cursor : '';
  const cursorHistory = pagination.scope === filterScope ? pagination.history : [];
  const search = catalogSearchValue(params, searchKey);
  const catalogQuery = useQuery({
    queryKey: queryKeys.pluginMarket.offers(tenantId, filters, cursor),
    queryFn: ({ signal }) =>
      pluginMarketApi.listOffers({ ...filters, cursor: cursor || undefined }, signal),
    enabled: Boolean(tenantId),
    placeholderData: (previous) => previous
  });
  const unfilteredCatalog = queryClient.getQueryData<PluginCatalogPage>(
    queryKeys.pluginMarket.offers(tenantId, { ...filters, contract: undefined }, '')
  );
  const detailQuery = useQuery({
    queryKey: selected
      ? queryKeys.pluginMarket.offer(
          tenantId,
          selected.offerId,
          selected.revisionId,
          selected.digest
        )
      : queryKeys.pluginMarket.offer(tenantId, 'none', 'none', 'none'),
    queryFn: ({ signal }) => pluginMarketApi.getOffer(selected!, signal),
    enabled: Boolean(tenantId && selected)
  });
  const visibleItems = useMemo(() => {
    const items = (catalogQuery.data?.items ?? []).filter(
      (item) =>
        (!selectedCategory || offerCategory(item) === selectedCategory) &&
        (!selectedContract || offerContract(item) === selectedContract)
    );
    if (!search) return items;
    return items.filter((item) =>
      [
        friendlyName(item),
        assetSearchText(item.display),
        friendlySummary(item),
        item.display.providerName,
        item.latestKnown.offerId,
        offerCategory(item),
        pluginContractSearchText(offerContract(item)),
        ...item.display.abilities
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(search)
    );
  }, [catalogQuery.data?.items, search, selectedCategory, selectedContract]);

  function updateFilter(name: string, value?: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    if (name === searchKey) {
      next.delete(searchKey === 'keyword' ? 'q' : 'keyword');
    }
    setPagination({ scope: '', cursor: '', history: [] });
    setParams(next, { replace: true });
  }

  function nextPage() {
    const next = catalogQuery.data?.nextCursor;
    if (!next) return;
    setPagination({ scope: filterScope, cursor: next, history: [...cursorHistory, cursor] });
  }

  function previousPage() {
    const history = [...cursorHistory];
    setPagination({ scope: filterScope, cursor: history.pop() ?? '', history });
  }

  const failure = catalogQuery.error ? pluginMarketFailure(catalogQuery.error) : undefined;
  const isLibrary = mode === 'library';
  const hasPaging = cursorHistory.length > 0 || Boolean(catalogQuery.data?.nextCursor);
  const filteredEmpty = Boolean(
    search || selectedCategory || selectedContract || filters.availability
  );
  const categoryOptions = useMemo(() => {
    const present = new Set<string>();
    for (const item of catalogQuery.data?.items ?? []) {
      const category = offerCategory(item);
      if (category) present.add(category);
    }
    if (selectedCategory) present.add(selectedCategory);
    return [
      { value: 'all' as const, label: interfaceCopy('全部') },
      ...[...present]
        .sort((left, right) => left.localeCompare(right))
        .map((category) => ({ value: category, label: categoryLabel(category) }))
    ];
  }, [catalogQuery.data?.items, selectedCategory, interfaceLanguage]);
  const searchParam =
    params.get(searchKey) ?? params.get(searchKey === 'keyword' ? 'q' : 'keyword') ?? '';

  return (
    <section
      className={`plugin-catalog-surface is-${mode}`}
      aria-label={isLibrary ? interfaceCopy('插件目录') : interfaceCopy('插件治理目录')}
    >
      <div className="plugin-catalog-toolbar">
        <UnifiedSearchInput
          className="plugin-catalog-search"
          allowClear

          value={searchParam}
          placeholder={interfaceCopy('搜索名称、用途、提供方或合同')}
          aria-label={interfaceCopy('搜索插件')}
          onChange={(value) => updateFilter(searchKey, value)}
        />
        {!settings && (
          <div
            className="plugin-catalog-layout tm-option-switch"
            role="group"
            aria-label={interfaceCopy('插件布局')}
          >
            <ControlButton
              htmlType="button"
              aria-label={interfaceCopy('列表视图')}
              title={interfaceCopy('列表视图')}
              aria-pressed={layout === 'list'}
              onClick={() => setLayout('list')}
            >
              <List size={17} aria-hidden />
            </ControlButton>
            <ControlButton
              htmlType="button"
              aria-label={interfaceCopy('网格视图')}
              title={interfaceCopy('网格视图')}
              aria-pressed={layout === 'grid'}
              onClick={() => setLayout('grid')}
            >
              <LayoutGrid size={16} aria-hidden />
            </ControlButton>
          </div>
        )}
      </div>
      <div className="plugin-catalog-filters">
        <PluginContractFilter
          contracts={[...(unfilteredCatalog?.items ?? []), ...(catalogQuery.data?.items ?? [])].map(
            offerContract
          )}
          value={selectedContract}
          onChange={(contract) => updateFilter('contract', contract || undefined)}
        />
        <div className="plugin-catalog-category-filter">
          <span>{interfaceCopy('用途')}</span>
          <CategoryTagFilter
            options={categoryOptions}
            value={selectedCategory || 'all'}
            onChange={(value) => updateFilter('category', value === 'all' ? undefined : value)}
          />
        </div>
      </div>
      {!catalogQuery.isLoading && !failure ? (
        <div className="plugin-catalog-result-heading">
          <span>
            {filteredEmpty ? interfaceCopy('筛选结果') : interfaceCopy('所有插件')}{' '}
            <strong>{visibleItems.length}</strong>
            {hasPaging ? <small>{interfaceCopy('本页')}</small> : null}
          </span>
          <span>
            {interfaceCopy('名称与用途')}
            <span className="plugin-catalog-result-hint"> {interfaceCopy(' · 点击查看详情')}</span>
          </span>
        </div>
      ) : null}

      {catalogQuery.isLoading ? (
        <CatalogLayout layout={layout} surface="outlined" density="comfortable">
          <div className={`plugin-catalog-grid is-${layout}`}>
            {Array.from({ length: 6 }, (_, index) => (
              <Card key={index}>
                <Skeleton active />
              </Card>
            ))}
          </div>
        </CatalogLayout>
      ) : failure ? (
        <Alert
          type="error"
          showIcon
          title={interfaceCopy('插件目录加载失败')}
          description={failure.message}
          action={
            <Button onClick={() => void catalogQuery.refetch()}>{interfaceCopy('重试')}</Button>
          }
        />
      ) : visibleItems.length === 0 ? (
        <Empty
          description={
            filteredEmpty ? interfaceCopy('没有匹配的插件') : interfaceCopy('暂无可用插件')
          }
        />
      ) : (
        <CatalogLayout layout={layout} surface="outlined" density="comfortable">
          <div className={`plugin-catalog-grid is-${layout}`}>
            {visibleItems.map((item) => (
              <PluginCard
                key={exactKey(item.latestKnown)}
                item={item}
                onDetail={() => {
                  if (onOpenDetail) {
                    onOpenDetail(item);
                    return;
                  }
                  setSelected(item.latestKnown);
                }}
              />
            ))}
          </div>
        </CatalogLayout>
      )}

      {hasPaging ? (
        <div className="plugin-catalog-pagination" aria-label={interfaceCopy('插件目录分页')}>
          <Button
            disabled={cursorHistory.length === 0 || catalogQuery.isFetching}
            onClick={previousPage}
          >
            {interfaceCopy('上一页')}
          </Button>
          <Text type="secondary">
            {interfaceCopy('第 ')}
            {cursorHistory.length + 1} {interfaceCopy(' 页 · ')}
            {visibleItems.length} {interfaceCopy(' 项')}
          </Text>
          <Button
            disabled={!catalogQuery.data?.nextCursor || catalogQuery.isFetching}
            onClick={nextPage}
          >
            {interfaceCopy('下一页')}
          </Button>
        </div>
      ) : null}

      <PluginDetailDrawer
        reference={selected}
        loading={detailQuery.isLoading}
        detail={detailQuery.data}
        error={detailQuery.error}
        onClose={() => setSelected(undefined)}
      />
    </section>
  );
}

function CategoryTagFilter({
  options,
  value,
  onChange
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  useInterfaceLanguage();
  return (
    <div
      className="plugin-catalog-tags tm-option-switch"
      role="listbox"
      aria-label={interfaceCopy('插件分类')}
      aria-orientation="horizontal"
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <ControlButton
            key={option.value}
            htmlType="button"
            role="option"
            aria-selected={selected}
            className={`plugin-catalog-tag${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.value === 'all' ? (
              <LayoutGrid size={14} strokeWidth={1.75} aria-hidden />
            ) : null}
            <span>{option.label}</span>
          </ControlButton>
        );
      })}
    </div>
  );
}

function PluginCard({ item, onDetail }: { item: PluginCatalogItem; onDetail: () => void }) {
  useInterfaceLanguage();
  return (
    <CatalogItem
      className={`plugin-catalog-card source-${item.source}`}
      item={{
        title: friendlyName(item),
        identifier: item.latestKnown.offerId,
        enterpriseProvided: item.enterpriseProvided,
        description: friendlySummary(item),
        icon: item.display.icon ? <img src={item.display.icon} alt="" /> : <LayoutGrid size={21} />,
        source: item.display.providerName || 'KeeCo',
        tags: item.display.abilities ?? [],
        status:
          item.availability?.status === 'available'
            ? interfaceCopy('可用')
            : item.availability?.status === 'degraded'
              ? interfaceCopy('受限')
              : undefined,
        meta: item.display.labels?.['plugin.release'] ?? undefined
      }}
      onOpen={onDetail}
      actions={
        <>
          <AvailabilityStatus
            status={item.availability?.status}
            reasonCode={item.availability?.reasonCode}
          />
          <Button
            type="text"
            aria-label={interfaceCopy('查看详情')}
            title={interfaceCopy('查看 {{v0}}', { v0: friendlyName(item) })}
            onClick={onDetail}
          >
            <ArrowRight size={16} aria-hidden />
          </Button>
        </>
      }
    />
  );
}

function PluginDetailDrawer({
  reference,
  loading,
  detail,
  error,
  onClose
}: {
  reference?: ExactOfferRef;
  loading: boolean;
  detail?: Awaited<ReturnType<typeof pluginMarketApi.getOffer>>;
  error: Error | null;
  onClose: () => void;
}) {
  useInterfaceLanguage();
  const offer = detail?.offer;
  return (
    <Drawer
      open={Boolean(reference)}
      onClose={onClose}
      title={offer ? friendlyName(offer) : reference?.offerId}
      overlaySize="wide"
      destroyOnHidden
    >
      {loading ? (
        <Skeleton active />
      ) : error ? (
        <Alert type="error" showIcon title={pluginMarketFailure(error).message} />
      ) : offer ? (
        <Space orientation="vertical" size={20} style={{ width: '100%' }}>
          <div className="plugin-detail-summary">
            <AvailabilityStatus
              status={detail?.availability?.status}
              reasonCode={detail?.availability?.reasonCode}
            />
            <AssetIdentifier value={reference?.offerId} />
            <Paragraph>{friendlySummary(offer)}</Paragraph>
          </div>
          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label={interfaceCopy('装配时机')}>
              {assemblyClassLabel(offer.assemblyClass)}
            </Descriptions.Item>
            <Descriptions.Item label={interfaceCopy('分类')}>
              {categoryLabel(offerCategory(offer))}
            </Descriptions.Item>
            <Descriptions.Item label={interfaceCopy('合同')}>
              {offerContract(offer) || interfaceCopy('暂未声明')}
            </Descriptions.Item>
            <Descriptions.Item label={interfaceCopy('配置')}>
              {offer.display.labels.configuration === 'required'
                ? interfaceCopy('需要配置')
                : interfaceCopy('无需配置')}
            </Descriptions.Item>
            <Descriptions.Item label={interfaceCopy('提供方')}>
              {offer.display.providerName || sourceLabel(offer.source)}
            </Descriptions.Item>
            <Descriptions.Item label={interfaceCopy('可执行操作')}>
              {offer.interface.allowedOperations.map(abilityLabel).join('、') ||
                interfaceCopy('暂未说明')}
            </Descriptions.Item>
          </Descriptions>
          <section>
            <Text strong>{interfaceCopy('依赖的其他插件')}</Text>
            {offer.dependencies.length ? (
              offer.dependencies.map((dependency) => (
                <div className="plugin-detail-dependency" key={exactKey(dependency)}>
                  <strong>{dependency.offerId}</strong>
                  <Text type="secondary">{interfaceCopy('组合时一并检查')}</Text>
                </div>
              ))
            ) : (
              <Text type="secondary">{interfaceCopy('不依赖其他插件')}</Text>
            )}
          </section>
        </Space>
      ) : null}
    </Drawer>
  );
}

function AvailabilityStatus({
  status = 'unknown',
  reasonCode = ''
}: {
  status?: PluginAvailability;
  reasonCode?: string;
}) {
  useInterfaceLanguage();
  const unconfigured = reasonCode.includes('unconfigured');
  const Icon =
    status === 'available'
      ? CheckCircle2
      : status === 'degraded'
        ? TriangleAlert
        : status === 'unavailable'
          ? XCircle
          : CircleHelp;
  return (
    <PluginStatus
      tone={
        unconfigured || status === 'degraded'
          ? 'warning'
          : status === 'available'
            ? 'success'
            : status === 'unavailable'
              ? 'danger'
              : 'neutral'
      }
    >
      <Icon size={14} aria-hidden />
      {unconfigured
        ? interfaceCopy('未配置')
        : reasonCode === 'deployment_registered'
          ? interfaceCopy('已部署 · 状态待确认')
          : availabilityLabel(status)}
    </PluginStatus>
  );
}

export function sourceLabel(source: PluginOfferSource) {
  return {
    system: interfaceCopy('平台内置'),
    plugin: interfaceCopy('插件提供'),
    managed: interfaceCopy('租户管理'),
    remote: interfaceCopy('外部服务')
  }[source];
}

export function availabilityLabel(status: PluginAvailability) {
  return {
    available: interfaceCopy('可用'),
    degraded: interfaceCopy('状态异常'),
    unavailable: interfaceCopy('不可用'),
    unknown: interfaceCopy('待确认')
  }[status];
}

export function assemblyClassLabel(assemblyClass: PluginAssemblyClass) {
  return assemblyClass === 'structural'
    ? interfaceCopy('开始前装配')
    : interfaceCopy('运行时可调整');
}

export function abilityLabel(value: string) {
  return (
    {
      decide: interfaceCopy('作出决策'),
      append: interfaceCopy('写入记忆'),
      commit: interfaceCopy('保存记忆'),
      recall: interfaceCopy('读取记忆'),
      generate: interfaceCopy('生成内容'),
      advance: interfaceCopy('推进任务'),
      plan: interfaceCopy('规划步骤'),
      replan: interfaceCopy('重新规划'),
      cancel: interfaceCopy('取消'),
      inspect: interfaceCopy('检查状态'),
      resume: interfaceCopy('继续运行'),
      start: interfaceCopy('开始运行'),
      forecast: interfaceCopy('查询预报'),
      loop: interfaceCopy('循环执行'),
      describe: interfaceCopy('查看说明'),
      read: interfaceCopy('读取内容'),
      observe: interfaceCopy('观察状态'),
      signal: interfaceCopy('发送信号')
    }[value.toLocaleLowerCase()] ?? value
  );
}

export function categoryLabel(category: string) {
  return pluginCategoryName(category);
}

export function offerCategory(
  item: Pick<PluginCatalogItem, 'display'> | Pick<PluginOfferRevision, 'display'>
) {
  return item.display.labels.category?.trim() ?? '';
}

export function offerContract(
  item: Pick<PluginCatalogItem, 'contract'> | Pick<PluginOfferRevision, 'contract'>
) {
  return item.contract;
}

export function friendlyName(item: Pick<PluginCatalogItem, 'display'>) {
  const original = localizedAsset(item.display, i18n.language || 'zh-CN').name.trim();
  return original || interfaceCopy('未命名插件');
}

export function friendlySummary(item: Pick<PluginCatalogItem, 'display'>) {
  return localizedAsset(item.display, i18n.language || 'zh-CN').description.trim();
}

function catalogSearchValue(params: URLSearchParams, searchKey: string) {
  return (params.get(searchKey) ?? params.get(searchKey === 'keyword' ? 'q' : 'keyword') ?? '')
    .trim()
    .toLocaleLowerCase();
}

function enumValue<T extends string>(value: string | null, values: readonly T[]): T | undefined {
  return value && values.includes(value as T) ? (value as T) : undefined;
}

function exactKey(reference: ExactOfferRef) {
  return `${reference.offerId}@${reference.revisionId}#${reference.digest}`;
}
