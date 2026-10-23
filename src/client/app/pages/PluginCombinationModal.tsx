import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  Button,
  CatalogBrowseControls,
  CatalogViewControls,
  Checkbox,
  Empty,
  Modal,
  type CatalogLayout
} from '@keeco/components/basic';
import {
  Ban,
  Check,
  Plug,
  Plus,
  SlidersHorizontal,
  TriangleAlert,
  UsersRound,
  X
} from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, type Ref } from 'react';
import type {
  AgentPluginOverrideView,
  ExecutionPluginCatalogItemView,
  PluginCombinationView
} from '@keeco/shared/api';
import { useSessionPluginCatalog } from '@keeco/shared/hooks';
import { PluginContractFilter, pluginContractSearchText } from '@keeco/shared/pluginMarket';
import { CatalogItem } from '@keeco/components/advanced';
import { PluginDetailPanel } from './PluginDetailDrawer';
import { executionPluginCatalogItemData } from './pluginPresentation';
import { pluginSupportsConfiguration } from './pluginConfigurationPresentation';
import './CollaborationPluginModal.css';
import './collaborationCatalogList.css';

const pluginMarketPageSize = 10;

export interface PluginCombinationAgent {
  id: string;
  name: string;
}

interface PluginCombinationPanelProps {
  enabled: boolean;
  combination: PluginCombinationView;
  agents?: PluginCombinationAgent[];
  defaultMode?: boolean;
  searchInputRef?: Ref<HTMLInputElement>;
  onChange: (combination: PluginCombinationView) => void;
  onInspectPlugin?: (plugin: ExecutionPluginCatalogItemView) => void;
}

interface PluginCombinationModalProps extends Omit<
  PluginCombinationPanelProps,
  'enabled' | 'searchInputRef'
> {
  open: boolean;
  /** Direct collaboration uses native capabilities, not Agent plugin pins. */
  directCollaboration?: boolean;
  capabilityMode?: 'auto' | 'manual';
  onCapabilityModeChange?: (mode: 'auto' | 'manual') => void;
  title?: string;
  onClose: () => void;
}

export function PluginCombinationModal({
  open,
  directCollaboration = false,
  capabilityMode,
  onCapabilityModeChange,
  combination,
  agents,
  title = '会话插件',
  defaultMode,
  onChange,
  onClose,
  onInspectPlugin
}: PluginCombinationModalProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [directoryTab, setDirectoryTab] = useState<'installed' | 'recommended' | 'community'>(
    'installed'
  );

  useEffect(() => {
    if (open) setDirectoryTab('installed');
  }, [open]);

  return (
    <Modal
      className="plugin-combination-modal"
      rootClassName="plugin-combination-modal-root"
      title={
        <div className="plugin-combination-modal__title">
          <span className="plugin-combination-modal__mark">
            <Plug size={19} aria-hidden />
          </span>
          <span>
            <strong>{title}</strong>
            {!directCollaboration ? (
              <small>{interfaceCopy('选择工具与能力，随时调整')}</small>
            ) : null}
          </span>
        </div>
      }
      open={open}
      overlaySize="wide"
      centered
      footer={null}
      onCancel={onClose}
      afterOpenChange={(opened) => {
        if (opened) searchInputRef.current?.focus({ preventScroll: true });
      }}
    >
      <div className="plugin-combination-modal__body is-planning is-market-open">
        {onCapabilityModeChange && !directCollaboration ? (
          <Alert
            type="info"
            title={
              <Checkbox
                checked={capabilityMode === 'auto'}
                onChange={(event) =>
                  onCapabilityModeChange(event.target.checked ? 'auto' : 'manual')
                }
              >
                {interfaceCopy('按需调用可用能力')}
              </Checkbox>
            }
            description={interfaceCopy(
              '根据任务调用你有权使用且已就绪的工具，无需预先选择。关闭后仅使用手动选择的插件。'
            )}
          />
        ) : null}
        <section
          className="plugin-combination-directory"
          aria-label={interfaceCopy('会话插件目录')}
        >
          <div
            className="plugin-combination-directory__tabs"
            role="tablist"
            aria-label={interfaceCopy('插件来源')}
          >
            <ControlButton
              htmlType="button"
              role="tab"
              id="plugin-directory-installed-tab"
              aria-controls="plugin-directory-content"
              aria-selected={directoryTab === 'installed'}
              onClick={() => setDirectoryTab('installed')}
            >
              {interfaceCopy('已安装')}
            </ControlButton>
            <ControlButton
              htmlType="button"
              role="tab"
              id="plugin-directory-recommended-tab"
              aria-controls="plugin-directory-content"
              aria-selected={directoryTab === 'recommended'}
              onClick={() => setDirectoryTab('recommended')}
            >
              {interfaceCopy('推荐')}
            </ControlButton>
            <ControlButton
              htmlType="button"
              role="tab"
              id="plugin-directory-community-tab"
              aria-controls="plugin-directory-content"
              aria-selected={directoryTab === 'community'}
              onClick={() => setDirectoryTab('community')}
            >
              {interfaceCopy('社区发现')}
            </ControlButton>
          </div>
          <div
            id="plugin-directory-content"
            role="tabpanel"
            aria-labelledby={`plugin-directory-${directoryTab}-tab`}
            className="plugin-combination-directory__content"
          >
            {directoryTab === 'community' ? (
              <div className="plugin-combination-community-empty">
                <Plug size={24} aria-hidden />
                <strong>{interfaceCopy('社区插件暂未接入')}</strong>
                <p>{interfaceCopy('社区目前还没有可用插件，接入后会显示在这里。')}</p>
              </div>
            ) : directoryTab === 'recommended' ? (
              <div className="plugin-combination-community-empty">
                <Plug size={24} aria-hidden />
                <strong>{interfaceCopy('暂无推荐插件')}</strong>
                <p>{interfaceCopy('推荐目录尚未接入，已可用的插件请在左侧标签查看。')}</p>
              </div>
            ) : directCollaboration ? (
              <DirectCollaborationPluginDirectory enabled={open} searchInputRef={searchInputRef} />
            ) : (
              <PluginCombinationPanel
                enabled={open}
                searchInputRef={searchInputRef}
                combination={combination}
                agents={agents}
                defaultMode={defaultMode}
                onChange={onChange}
                onInspectPlugin={onInspectPlugin}
              />
            )}
          </div>
        </section>
        <footer className={`plugin-combination-footer${directCollaboration ? ' is-native' : ''}`}>
          {!directCollaboration ? (
            <span>
              <span className="plugin-selection-count">
                {combination.collaborationPluginIds.length}
              </span>
              {capabilityMode === 'auto'
                ? interfaceCopy(' 个手动选择，其他能力按需调用')
                : interfaceCopy(' 个插件用于当前会话')}
            </span>
          ) : null}
          <Button type="primary" onClick={onClose}>
            {interfaceCopy('完成')}
          </Button>
        </footer>
      </div>
    </Modal>
  );
}

function DirectCollaborationPluginDirectory({
  enabled,
  searchInputRef
}: {
  enabled: boolean;
  searchInputRef?: Ref<HTMLInputElement>;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const catalog = useSessionPluginCatalog({ enabled });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'configurable'>('all');
  const [sort, setSort] = useState<'default' | 'name'>('default');
  const [layout, setLayout] = useState<CatalogLayout>('list');
  const availablePlugins = (catalog.data?.items ?? []).filter(
    (plugin) => plugin.availability === 'ready'
  );
  const matchingPlugins = availablePlugins
    .filter(
      (plugin) =>
        (filter === 'all' || pluginSupportsConfiguration(plugin)) &&
        `${plugin.name} ${plugin.summary} ${plugin.providerName}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase())
    )
    .sort((left, right) =>
      sort === 'name' ? left.name.localeCompare(right.name, interfaceLocale()) : 0
    );

  return (
    <div className="plugin-combination-native">
      <CatalogBrowseControls
        searchInputRef={searchInputRef}
        searchLabel="搜索已安装的会话插件"
        searchPlaceholder={interfaceCopy('搜索插件名称或用途…')}
        searchValue={search}
        onSearchChange={setSearch}
        filterLabel="已安装的会话插件筛选"
        options={[
          {
            value: 'all',
            label: interfaceCopy('全部插件 {{v0}}', { v0: availablePlugins.length })
          },
          {
            value: 'configurable',
            label: interfaceCopy('可配置 {{v0}}', {
              v0: availablePlugins.filter(pluginSupportsConfiguration).length
            })
          }
        ]}
        value={filter}
        onFilterChange={setFilter}
        searchActions={
          <CatalogViewControls
            label={interfaceCopy('已安装的会话插件')}
            sort={sort}
            sortOptions={[
              { value: 'default', label: interfaceCopy('默认排序') },
              { value: 'name', label: interfaceCopy('名称排序') }
            ]}
            onSortChange={setSort}
            layout={layout}
            onLayoutChange={setLayout}
          />
        }
      />
      <div className="plugin-combination-native__results" aria-live="polite">
        {catalog.error ? (
          <Alert
            type="warning"
            showIcon
            title={interfaceCopy('暂时无法读取已安装插件')}
            description={interfaceCopy('请稍后重试，当前状态不能代表插件不可用。')}
          />
        ) : catalog.isLoading ? (
          <div className="plugin-combination-native__status">
            {interfaceCopy('正在读取已安装插件…')}
          </div>
        ) : matchingPlugins.length ? (
          <div
            className="plugin-combination-native__list collaboration-catalog-list"
            data-layout={layout}
          >
            {matchingPlugins.map((plugin) => (
              <CatalogItem
                key={plugin.id}
                item={executionPluginCatalogItemData(
                  plugin,
                  plugin.selectable ? '工具已就绪' : '已启用'
                )}
              />
            ))}
          </div>
        ) : (
          <div className="plugin-combination-native__status">
            {search.trim() || filter !== 'all'
              ? interfaceCopy('没有找到匹配的已安装插件')
              : interfaceCopy('当前没有可供任务调用的插件；安装并启用后会显示在这里。')}
          </div>
        )}
      </div>
    </div>
  );
}

export function PluginCombinationPanel({
  enabled,
  combination,
  agents = [],
  defaultMode = false,
  searchInputRef,
  onChange,
  onInspectPlugin
}: PluginCombinationPanelProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const catalog = useSessionPluginCatalog({ enabled });
  const [scope, setScope] = useState('collaboration');
  const [inspecting, setInspecting] = useState<ExecutionPluginCatalogItemView | null>(null);
  const inspectPlugin = onInspectPlugin ?? setInspecting;
  const detailPlugin =
    !onInspectPlugin && inspecting
      ? (catalog.data?.items.find((item) => item.id === inspecting.id) ?? inspecting)
      : null;
  const [marketSearch, setMarketSearch] = useState('');
  const [contractFilter, setContractFilter] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [catalogSort, setCatalogSort] = useState<'default' | 'name'>('default');
  const [catalogLayout, setCatalogLayout] = useState<CatalogLayout>('list');
  const [visibleMarketCount, setVisibleMarketCount] = useState(pluginMarketPageSize);
  const deferredMarketSearch = useDeferredValue(marketSearch.trim().toLocaleLowerCase());
  const filteredMarketCountRef = useRef(0);
  const loadMoreObserverRef = useRef<IntersectionObserver | null>(null);
  const selectedAgent = agents.find((agent) => agent.id === scope);
  const override = selectedAgent
    ? combination.agentOverrides.find((item) => item.agentId === selectedAgent.id)
    : undefined;

  useEffect(() => {
    setVisibleMarketCount(pluginMarketPageSize);
  }, [deferredMarketSearch, contractFilter, selectedOnly, catalogSort, scope]);

  useEffect(() => {
    if (enabled) return;
    setInspecting(null);
    setMarketSearch('');
    setContractFilter('');
    setSelectedOnly(false);
    setCatalogSort('default');
    setCatalogLayout('list');
    setVisibleMarketCount(pluginMarketPageSize);
  }, [enabled]);

  useEffect(() => {
    return () => {
      loadMoreObserverRef.current?.disconnect();
      loadMoreObserverRef.current = null;
    };
  }, []);

  function toggleCollaboration(pluginId: string) {
    const selected = combination.collaborationPluginIds.includes(pluginId);
    const collaborationPluginIds = selected
      ? combination.collaborationPluginIds.filter((id) => id !== pluginId)
      : [...combination.collaborationPluginIds, pluginId];
    const agentOverrides = combination.agentOverrides
      .map((item) => ({
        ...item,
        addPluginIds: item.addPluginIds.filter((id) => id !== pluginId),
        excludePluginIds: selected
          ? item.excludePluginIds.filter((id) => id !== pluginId)
          : item.excludePluginIds
      }))
      .filter((item) => item.addPluginIds.length || item.excludePluginIds.length);
    onChange(normalizeCombination({ collaborationPluginIds, agentOverrides }));
  }

  function toggleAgent(pluginId: string) {
    if (!selectedAgent) return;
    const inherited = combination.collaborationPluginIds.includes(pluginId);
    const current = override ?? {
      agentId: selectedAgent.id,
      addPluginIds: [],
      excludePluginIds: []
    };
    const next: AgentPluginOverrideView = inherited
      ? {
          ...current,
          excludePluginIds: current.excludePluginIds.includes(pluginId)
            ? current.excludePluginIds.filter((id) => id !== pluginId)
            : [...current.excludePluginIds, pluginId],
          addPluginIds: current.addPluginIds.filter((id) => id !== pluginId)
        }
      : {
          ...current,
          addPluginIds: current.addPluginIds.includes(pluginId)
            ? current.addPluginIds.filter((id) => id !== pluginId)
            : [...current.addPluginIds, pluginId],
          excludePluginIds: current.excludePluginIds.filter((id) => id !== pluginId)
        };
    const agentOverrides = [
      ...combination.agentOverrides.filter((item) => item.agentId !== selectedAgent.id),
      ...(next.addPluginIds.length || next.excludePluginIds.length ? [next] : [])
    ];
    onChange(normalizeCombination({ ...combination, agentOverrides }));
  }

  const catalogItems = catalog.data?.items ?? [];
  const choices = catalogItems.map((plugin) => {
    const baseSelected = combination.collaborationPluginIds.includes(plugin.id);
    const excluded = Boolean(override?.excludePluginIds.includes(plugin.id));
    const added = Boolean(override?.addPluginIds.includes(plugin.id));
    const active = selectedAgent ? (baseSelected && !excluded) || added : baseSelected;
    const presentation: { state?: string; action: string } = selectedAgent
      ? excluded
        ? { state: '已停用', action: '恢复' }
        : added
          ? { state: '仅此智能体', action: '移除' }
          : baseSelected
            ? { state: '会话共用', action: '停用' }
            : { action: '添加' }
      : active
        ? { state: '已添加', action: '移除' }
        : { action: '添加' };
    return {
      plugin,
      active,
      ...presentation,
      onToggle: () => (selectedAgent ? toggleAgent(plugin.id) : toggleCollaboration(plugin.id))
    };
  });
  const selectedChoices = choices.filter((choice) => choice.active);
  const unavailableSelectedIds =
    catalog.data && !catalog.error
      ? effectivePluginIds(combination, selectedAgent?.id).filter(
          (id) => !catalogItems.some((plugin) => plugin.id === id)
        )
      : [];
  const filteredMarketChoices = choices.filter(({ plugin, active }) => {
    if (selectedOnly && !active) return false;
    if (contractFilter && plugin.contract !== contractFilter) return false;
    if (!deferredMarketSearch) return true;
    return [
      plugin.name,
      plugin.summary,
      plugin.providerName,
      pluginContractSearchText(plugin.contract),
      ...plugin.abilities.map((ability) => ability.id)
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(deferredMarketSearch);
  });
  const sortedMarketChoices =
    catalogSort === 'name'
      ? [...filteredMarketChoices].sort((left, right) =>
          left.plugin.name.localeCompare(right.plugin.name, interfaceLocale())
        )
      : filteredMarketChoices;
  const visibleMarketChoices = sortedMarketChoices.slice(0, visibleMarketCount);
  const hasMoreMarket = visibleMarketCount < filteredMarketChoices.length;
  filteredMarketCountRef.current = filteredMarketChoices.length;

  const bindLoadMoreSentinel = (node: HTMLDivElement | null) => {
    loadMoreObserverRef.current?.disconnect();
    loadMoreObserverRef.current = null;
    if (!node) return;

    const scrollRoot =
      (node.closest('.agent-home-workspace-pane') as HTMLElement | null) ??
      (node.closest('.plugin-picker-results') as HTMLElement | null);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleMarketCount((current) => {
          const total = filteredMarketCountRef.current;
          if (current >= total) return current;
          return Math.min(current + pluginMarketPageSize, total);
        });
      },
      {
        root: scrollRoot,
        rootMargin: '80px 0px',
        threshold: 0
      }
    );
    loadMoreObserverRef.current = observer;
    observer.observe(node);
  };

  const scopeNavigation =
    !defaultMode && agents.length ? (
      <aside
        hidden={Boolean(detailPlugin)}
        className="plugin-combination-scope-panel"
        aria-label={interfaceCopy('插件组合层级')}
      >
        <Disclosure>
          <Disclosure.Summary>{interfaceCopy('按成员设置插件')}</Disclosure.Summary>
          <nav className="plugin-combination-scopes tm-option-switch">
            <ControlButton
              htmlType="button"
              className={scope === 'collaboration' ? 'is-active' : undefined}
              onClick={() => setScope('collaboration')}
            >
              <UsersRound size={15} aria-hidden />
              <span>
                <strong>{interfaceCopy('会话共用')}</strong>
                <small>
                  {combination.collaborationPluginIds.length}
                  {interfaceCopy(' 项')}
                </small>
              </span>
            </ControlButton>
            {agents.map((agent) => (
              <ControlButton
                key={agent.id}
                htmlType="button"
                className={scope === agent.id ? 'is-active' : undefined}
                onClick={() => setScope(agent.id)}
              >
                <span className="plugin-combination-avatar" aria-hidden>
                  {agent.name.slice(0, 1)}
                </span>
                <span>
                  <strong>{agent.name}</strong>
                  <small>
                    {interfaceCopy('已选 ')}
                    {effectivePluginIds(combination, agent.id).length}
                    {interfaceCopy(' 项')}
                  </small>
                </span>
              </ControlButton>
            ))}
          </nav>
        </Disclosure>
      </aside>
    ) : null;

  return (
    <div
      className={`plugin-combination-workspace${scopeNavigation ? '' : ' is-single'}${detailPlugin ? ' is-inspecting' : ''}`}
    >
      {scopeNavigation}
      <main hidden={Boolean(detailPlugin)} className="plugin-combination-main is-catalog">
        <div className="plugin-picker-toolbar">
          <CatalogBrowseControls
            searchInputRef={searchInputRef}
            searchLabel="搜索插件市场"
            searchPlaceholder={interfaceCopy('搜索插件名称、用途或合同…')}
            searchValue={marketSearch}
            onSearchChange={setMarketSearch}
            filterLabel="插件显示范围"
            options={[
              { value: 'all', label: interfaceCopy('全部插件 {{v0}}', { v0: choices.length }) },
              {
                value: 'selected',
                label: interfaceCopy('已选 {{v0}}', { v0: selectedChoices.length })
              }
            ]}
            value={selectedOnly ? 'selected' : 'all'}
            onFilterChange={(value) => setSelectedOnly(value === 'selected')}
            searchActions={
              <CatalogViewControls
                label={interfaceCopy('会话插件目录')}
                sort={catalogSort}
                sortOptions={[
                  { value: 'default', label: interfaceCopy('默认排序') },
                  { value: 'name', label: interfaceCopy('名称排序') }
                ]}
                onSortChange={setCatalogSort}
                layout={catalogLayout}
                onLayoutChange={setCatalogLayout}
              />
            }
          />
          <div className="plugin-picker-list-toolbar">
            <PluginContractFilter
              contracts={catalogItems.map((plugin) => plugin.contract)}
              value={contractFilter}
              onChange={setContractFilter}
            />
            <span className="plugin-picker-result-count" role="status">
              {deferredMarketSearch || contractFilter
                ? interfaceCopy('找到 {{v0}} 项', { v0: filteredMarketChoices.length })
                : unavailableSelectedIds.length
                  ? interfaceCopy('{{v0}} 项 · {{v1}} 项待清理', {
                      v0: selectedChoices.length,
                      v1: unavailableSelectedIds.length
                    })
                  : selectedAgent?.name}
            </span>
          </div>
        </div>
        <div
          className="plugin-picker-results"
          aria-label={selectedOnly ? interfaceCopy('已选插件') : interfaceCopy('插件目录')}
        >
          {catalog.error ? (
            <Alert
              type="warning"
              showIcon
              title={interfaceCopy('暂时读不到可用插件')}
              description={interfaceCopy('插件市场和运行服务可能正在刷新，请稍后重试。')}
            />
          ) : null}
          {catalog.isLoading ? (
            <div className="collaboration-plugin-drawer__loading">
              {interfaceCopy('正在读取你的插件库…')}
            </div>
          ) : null}

          {!catalog.isLoading && !catalog.error && unavailableSelectedIds.length ? (
            <div
              className="plugin-combination-stale"
              role="group"
              aria-label={interfaceCopy('已选插件不可用')}
            >
              <TriangleAlert size={16} aria-hidden />
              <span>
                <strong>
                  {unavailableSelectedIds.length}
                  {interfaceCopy(' 个已选插件已不在目录中')}
                </strong>
                <small>{interfaceCopy('清理后可重新选择。')}</small>
              </span>
              <ConfirmActionButton
                htmlType="button"
                className="plugin-quiet-action"
                aria-label={interfaceCopy('移除不可用插件')}
                confirmTitle="清理不可用的插件？"
                confirmContent="这些插件及其组合配置将从当前选择中移除。"
                onConfirm={() =>
                  onChange(
                    removeUnavailablePlugins(combination, unavailableSelectedIds, selectedAgent?.id)
                  )
                }
              >
                {interfaceCopy('一键清理')}
              </ConfirmActionButton>
            </div>
          ) : null}
          {!catalog.isLoading && !catalog.error && visibleMarketChoices.length ? (
            <>
              <div
                className="plugin-combination-list is-market collaboration-catalog-list"
                data-layout={catalogLayout}
              >
                {visibleMarketChoices.map((choice) => (
                  <PluginChoice key={choice.plugin.id} {...choice} onInspect={inspectPlugin} />
                ))}
              </div>
              {hasMoreMarket ? (
                <div
                  key={`plugin-market-load-more-${visibleMarketCount}`}
                  ref={bindLoadMoreSentinel}
                  className="plugin-combination-market-sentinel"
                  aria-hidden
                />
              ) : null}
            </>
          ) : !catalog.isLoading && !catalog.error ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                deferredMarketSearch || contractFilter
                  ? '没有找到匹配的插件'
                  : selectedOnly
                    ? '尚未选择插件'
                    : '暂无可用插件'
              }
            />
          ) : null}
        </div>
      </main>
      {detailPlugin ? (
        <PluginDetailPanel plugin={detailPlugin} onClose={() => setInspecting(null)} />
      ) : null}
    </div>
  );
}

function PluginChoice({
  plugin,
  active,
  state,
  action,
  onToggle,
  onInspect
}: {
  plugin: ExecutionPluginCatalogItemView;
  active: boolean;
  state?: string;
  action: string;
  onToggle: () => void;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const canToggle = active || plugin.selectable;
  const canConfigure = Boolean(onInspect && pluginSupportsConfiguration(plugin));
  const platformManaged =
    plugin.availability === 'ready' &&
    !plugin.selectable &&
    (plugin.contract === 'cordis.service' || plugin.statusDetail === 'plugin_managed_by_platform');
  return (
    <article className="plugin-combination-catalog-row">
      <CatalogItem
        className={active ? 'is-selected' : ''}
        interactionRole="button"
        ariaLabel={`查看插件 ${plugin.name}`}
        item={executionPluginCatalogItemData(plugin, state)}
        onOpen={onInspect ? () => onInspect(plugin) : undefined}
        actions={
          <div className="plugin-combination-choice-actions">
            {canConfigure ? (
              <ControlButton
                htmlType="button"
                className="plugin-quiet-action plugin-choice-configure"
                aria-label={interfaceCopy('配置插件 {{v0}}', { v0: plugin.name })}
                title={interfaceCopy('配置 {{v0}}', { v0: plugin.name })}
                onClick={() => onInspect?.(plugin)}
              >
                <SlidersHorizontal size={15} aria-hidden />
              </ControlButton>
            ) : null}
            {canToggle ? (
              <ControlButton
                htmlType="button"
                className={`plugin-quiet-action plugin-choice-toggle${active ? ' is-selected' : ' is-add'}`}
                aria-label={action}
                aria-pressed={active}
                title={`${action} ${plugin.name}`}
                onClick={onToggle}
              >
                {active ? (
                  <>
                    <span className="plugin-choice-selected" aria-hidden>
                      <Check size={14} />
                      {interfaceCopy('已选')}
                    </span>
                    <span className="plugin-choice-remove" aria-hidden>
                      <X size={14} />
                      {action}
                    </span>
                  </>
                ) : (
                  <>
                    <Plus size={14} aria-hidden />
                    {action}
                  </>
                )}
              </ControlButton>
            ) : !canConfigure && !platformManaged ? (
              <span
                className="plugin-combination-unavailable"
                aria-label={interfaceCopy('不可用')}
                title={interfaceCopy('不可用')}
              >
                <Ban size={16} aria-hidden />
              </span>
            ) : null}
          </div>
        }
      />
    </article>
  );
}

export function normalizeCombination(value: PluginCombinationView): PluginCombinationView {
  const collaborationPluginIds = [...new Set(value.collaborationPluginIds)].sort();
  const agentOverrides = value.agentOverrides
    .map((override) => ({
      agentId: override.agentId,
      addPluginIds: [...new Set(override.addPluginIds)].sort(),
      excludePluginIds: [...new Set(override.excludePluginIds)].sort()
    }))
    .filter((override) => override.addPluginIds.length || override.excludePluginIds.length)
    .sort((left, right) => left.agentId.localeCompare(right.agentId));
  return { collaborationPluginIds, agentOverrides };
}

export function effectivePluginIds(combination: PluginCombinationView, agentId?: string): string[] {
  const effective = new Set(combination.collaborationPluginIds);
  const override = combination.agentOverrides.find((item) => item.agentId === agentId);
  override?.excludePluginIds.forEach((id) => effective.delete(id));
  override?.addPluginIds.forEach((id) => effective.add(id));
  return [...effective].sort();
}

/** Removing unavailable selections respects the same scope rules as removing one plugin. */
export function removeUnavailablePlugins(
  combination: PluginCombinationView,
  unavailableIds: string[],
  agentId?: string
): PluginCombinationView {
  const unavailable = new Set(unavailableIds);
  if (!agentId) {
    return normalizeCombination({
      collaborationPluginIds: combination.collaborationPluginIds.filter(
        (id) => !unavailable.has(id)
      ),
      agentOverrides: combination.agentOverrides.map((override) => ({
        ...override,
        addPluginIds: override.addPluginIds.filter((id) => !unavailable.has(id)),
        excludePluginIds: override.excludePluginIds.filter((id) => !unavailable.has(id))
      }))
    });
  }
  const current = combination.agentOverrides.find((override) => override.agentId === agentId) ?? {
    agentId,
    addPluginIds: [],
    excludePluginIds: []
  };
  return normalizeCombination({
    ...combination,
    agentOverrides: [
      ...combination.agentOverrides.filter((override) => override.agentId !== agentId),
      {
        ...current,
        addPluginIds: current.addPluginIds.filter((id) => !unavailable.has(id)),
        excludePluginIds: [
          ...current.excludePluginIds,
          ...combination.collaborationPluginIds.filter((id) => unavailable.has(id))
        ]
      }
    ]
  });
}
