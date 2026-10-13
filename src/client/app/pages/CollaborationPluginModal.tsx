import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import type {
  CollaborationPluginCatalogView,
  CollaborationPluginGroupView,
  CollaborationRunView,
  ExecutionPluginCatalogItemView
} from '@keeco/shared/api';
import {
  useCollaborationPluginCatalog,
  useCollaborationPlugins,
  useReviseCollaborationPlugins
} from '@keeco/shared/hooks';
import {
  Alert,
  Select as AntSelect,
  Button,
  CatalogBrowseControls,
  CatalogViewControls,
  Modal,
  Button as TextButton,
  type CatalogLayout as CatalogLayoutMode
} from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Ban, Plug } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import './CollaborationPluginModal.css';
import { PluginDetailPanel } from './PluginDetailDrawer';
import './collaborationCatalogList.css';
import { pluginSupportsConfiguration } from './pluginConfigurationPresentation';
import { executionPluginCatalogItemData } from './pluginPresentation';

type RuntimePluginFilter = 'all' | 'mounted' | 'available';
type RuntimePluginSort = 'default' | 'name';

interface CollaborationPluginPanelProps {
  enabled: boolean;
  run?: CollaborationRunView;
  onPluginCountChange?: (count: number) => void;
  onInspectPlugin?: (plugin: ExecutionPluginCatalogItemView) => void;
}

interface CollaborationPluginModalProps extends Omit<CollaborationPluginPanelProps, 'enabled'> {
  open: boolean;
  onClose: () => void;
}

export function CollaborationPluginModal({
  open,
  run,
  onPluginCountChange,
  onClose,
  onInspectPlugin
}: CollaborationPluginModalProps) {
  return (
    <Modal
      className="plugin-combination-modal collaboration-plugin-modal"
      rootClassName="plugin-combination-modal-root"
      title={
        <div className="plugin-combination-modal__title">
          <span className="plugin-combination-modal__mark">
            <Plug size={19} aria-hidden />
          </span>
          <span>
            <strong>当前任务的插件</strong>
            <small>管理本轮执行使用的工具与能力</small>
          </span>
        </div>
      }
      open={open}
      overlaySize="wide"
      centered
      footer={null}
      onCancel={onClose}
    >
      <div className="plugin-combination-modal__body collaboration-plugin-modal__body">
        <CollaborationPluginPanel
          enabled={open}
          run={run}
          onPluginCountChange={onPluginCountChange}
          onInspectPlugin={onInspectPlugin}
        />
        <footer className="plugin-combination-footer">
          <span>个人配置仅供自己使用</span>
          <Button type="primary" onClick={onClose}>
            完成
          </Button>
        </footer>
      </div>
    </Modal>
  );
}

export function CollaborationPluginPanel({
  enabled,
  run,
  onPluginCountChange,
  onInspectPlugin
}: CollaborationPluginPanelProps) {
  const [selectedStepId, setSelectedStepId] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [undoRevision, setUndoRevision] = useState<{
    runId: string;
    stepId: string;
    revision: number;
    attachPluginIds: string[];
    detachPluginIds: string[];
  } | null>(null);
  const [inspecting, setInspecting] = useState<ExecutionPluginCatalogItemView | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<RuntimePluginFilter>('all');
  const [catalogSort, setCatalogSort] = useState<RuntimePluginSort>('default');
  const [catalogLayout, setCatalogLayout] = useState<CatalogLayoutMode>('list');
  const inspectPlugin = onInspectPlugin ?? setInspecting;
  const readOnly = run?.presentation?.lifecycle === 'terminal';
  const activeCatalogFilter = readOnly && catalogFilter === 'available' ? 'all' : catalogFilter;
  const catalog = useCollaborationPluginCatalog({ enabled });
  const plugins = useCollaborationPlugins(run?.collaborationId, run?.runId, {
    enabled: enabled && Boolean(run),
    refetchInterval: (query) => {
      if (readOnly) return false;
      if (run?.status === 'running' || successMessage) return 1_500;
      if (query.state.data?.preparing) return 1_500;
      const groups = query.state.data?.groups ?? [];
      if (groups.some((group) => !group.catalog.canRevise)) return 1_500;
      return false;
    }
  });
  const revise = useReviseCollaborationPlugins();
  const groups = plugins.data?.groups ?? [];
  const currentCordisPlugins = visiblePlugins(
    plugins.data?.currentPlugins ??
      (catalog.data?.items ?? []).filter(
        (plugin) => plugin.cordisIdentity || plugin.contract === 'cordis.service'
      ),
    catalogSearch,
    catalogSort
  );
  const selectedRunPluginIds = useMemo(
    () => plugins.data?.selectedPluginIds ?? runPluginIds(run),
    [plugins.data?.selectedPluginIds, run]
  );
  const pinnedOrchestrators = useMemo(
    () => selectedOrchestrators(catalog.data, selectedRunPluginIds),
    [catalog.data, selectedRunPluginIds]
  );
  const selectedTools = (catalog.data?.items ?? []).filter(
    (plugin) =>
      !groups.length &&
      selectedRunPluginIds.includes(plugin.id) &&
      plugin.contract !== 'harness.orchestrator.v1'
  );
  const visiblePinnedOrchestrators =
    activeCatalogFilter === 'available'
      ? []
      : visiblePlugins(pinnedOrchestrators, catalogSearch, catalogSort);
  const visibleSelectedTools =
    activeCatalogFilter === 'available'
      ? []
      : visiblePlugins(selectedTools, catalogSearch, catalogSort);
  const loadingSelectedPlugins =
    !pinnedOrchestrators.length &&
    (plugins.isLoading || (selectedRunPluginIds.length > 0 && catalog.isLoading));
  const selectedGroup = useMemo(
    () => groups.find((group) => group.stepId === selectedStepId) ?? groups[0],
    [groups, selectedStepId]
  );
  const detailPlugin =
    !onInspectPlugin && inspecting
      ? readOnly
        ? inspecting
        : (catalog.data?.items.find((item) => item.id === inspecting.id) ?? inspecting)
      : null;

  useEffect(() => {
    setSelectedStepId('');
    setSuccessMessage('');
    setUndoRevision(null);
    setInspecting(null);
    setCatalogSearch('');
    setCatalogFilter('all');
    setCatalogSort('default');
    setCatalogLayout('list');
  }, [run?.runId]);

  useEffect(() => {
    if (!enabled) setInspecting(null);
  }, [enabled]);

  useEffect(() => {
    if (!groups.length) return;
    if (!groups.some((group) => group.stepId === selectedStepId)) {
      setSelectedStepId(groups[0].stepId);
    }
  }, [groups, selectedStepId]);

  useEffect(() => {
    const pluginIds = new Set(selectedRunPluginIds);
    groups.forEach((group) => group.catalog.items.forEach((item) => pluginIds.add(item.id)));
    onPluginCountChange?.(pluginIds.size);
  }, [groups, onPluginCountChange, selectedRunPluginIds]);

  async function reviseGroup(
    group: CollaborationPluginGroupView,
    attachPluginIds: string[],
    detachPluginIds: string[],
    message: string
  ) {
    if (!run || readOnly || !group.catalog.canRevise || revise.isPending) return;
    setSuccessMessage('');
    try {
      const result = await revise.mutateAsync({
        collaborationId: run.collaborationId,
        runId: run.runId,
        stepId: group.stepId,
        expectedRevision: group.catalog.revision,
        revisionToken: group.catalog.revisionToken,
        attachPluginIds,
        detachPluginIds
      });
      if (result?.group?.catalog) {
        setUndoRevision({
          runId: run.runId,
          stepId: group.stepId,
          revision: result.group.catalog.revision,
          attachPluginIds: detachPluginIds,
          detachPluginIds: attachPluginIds
        });
      }
      setSuccessMessage(message);
    } catch {
      // The mutation refreshes the catalog after a revision conflict.
    }
  }

  async function restorePreviousSelection() {
    if (!run || !undoRevision || readOnly || revise.isPending) return;
    const current = groups.find((group) => group.stepId === undoRevision.stepId);
    if (
      undoRevision.runId !== run.runId ||
      !current?.catalog.canRevise ||
      current.catalog.revision !== undoRevision.revision
    )
      return;
    try {
      await revise.mutateAsync({
        collaborationId: run.collaborationId,
        runId: run.runId,
        stepId: current.stepId,
        expectedRevision: current.catalog.revision,
        revisionToken: current.catalog.revisionToken,
        attachPluginIds: undoRevision.attachPluginIds,
        detachPluginIds: undoRevision.detachPluginIds
      });
      setUndoRevision(null);
      setSuccessMessage('已恢复上一个插件组合；已经发生的调用仍保留在执行记录中。');
    } catch {
      setUndoRevision(null);
      setSuccessMessage('');
    }
  }

  return (
    <div
      className={`plugin-combination-workspace${groups.length ? '' : ' is-single'}${detailPlugin ? ' is-inspecting' : ''}`}
    >
      {groups.length ? (
        <aside hidden={Boolean(detailPlugin)} className="plugin-combination-scope-panel is-runtime">
          <header>
            <span>执行任务的智能体</span>
          </header>
          <AgentPicker
            groups={groups}
            selectedStepId={selectedGroup?.stepId ?? ''}
            onSelect={setSelectedStepId}
          />
        </aside>
      ) : null}

      <main hidden={Boolean(detailPlugin)} className="plugin-combination-main">
        {successMessage ? (
          <Alert
            type="success"
            showIcon
            title={successMessage}
            action={
              undoRevision && !readOnly ? (
                <Button
                  size="small"
                  disabled={
                    revise.isPending ||
                    !groups.find(
                      (group) =>
                        group.stepId === undoRevision.stepId &&
                        group.catalog.canRevise &&
                        group.catalog.revision === undoRevision.revision
                    )
                  }
                  onClick={() => void restorePreviousSelection()}
                >
                  恢复上一个组合
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {revise.error ? <Alert type="warning" showIcon title="插件列表已更新，请重试" /> : null}
        {plugins.error ? <Alert type="warning" showIcon title="执行步骤插件加载失败" /> : null}
        {catalog.error && selectedRunPluginIds.length ? (
          <Alert type="warning" showIcon title="编排插件加载失败" />
        ) : null}

        {plugins.data && (selectedGroup || pinnedOrchestrators.length || selectedTools.length) ? (
          <CatalogBrowseControls
            searchLabel="搜索本轮插件"
            searchPlaceholder="搜索插件名称、说明或提供方"
            searchValue={catalogSearch}
            onSearchChange={setCatalogSearch}
            filterLabel="本轮插件范围"
            options={[
              { value: 'all', label: '全部插件' },
              { value: 'mounted', label: '已装载' },
              ...(!readOnly ? [{ value: 'available' as const, label: '可添加' }] : [])
            ]}
            value={activeCatalogFilter}
            onFilterChange={setCatalogFilter}
            searchActions={
              <CatalogViewControls
                label="本轮插件"
                sort={catalogSort}
                sortOptions={[
                  { value: 'default', label: '默认排序' },
                  { value: 'name', label: '名称排序' }
                ]}
                onSortChange={setCatalogSort}
                layout={catalogLayout}
                onLayoutChange={setCatalogLayout}
              />
            }
          />
        ) : null}

        {visiblePinnedOrchestrators.length ? (
          <PinnedOrchestrators
            plugins={visiblePinnedOrchestrators}
            layout={catalogLayout}
            onInspect={inspectPlugin}
          />
        ) : null}

        {visibleSelectedTools.length ? (
          <section className="collaboration-plugin-group" aria-label="本轮选择的插件">
            <div className="collaboration-plugin-group__section-title">
              <strong>本轮选择的插件</strong>
              <span>{visibleSelectedTools.length} 项</span>
            </div>
            <p className="plugin-quiet-label">随本轮任务提交，实际使用情况见调用记录。</p>
            <CatalogLayout
              layout={catalogLayout}
              surface="outlined"
              iconTone="transparent"
              density="compact"
            >
              <div
                className="collaboration-plugin-group__items collaboration-catalog-list"
                data-layout={catalogLayout}
              >
                {visibleSelectedTools.map((plugin) => (
                  <PluginCatalogRow key={plugin.id} plugin={plugin} onInspect={inspectPlugin} />
                ))}
              </div>
            </CatalogLayout>
          </section>
        ) : null}

        {loadingSelectedPlugins ? (
          <div className="collaboration-plugin-drawer__loading">正在加载插件…</div>
        ) : null}

        {plugins.data?.preparing && !loadingSelectedPlugins && !pinnedOrchestrators.length ? (
          <div className="collaboration-plugin-drawer__loading">正在准备编排…</div>
        ) : null}

        {plugins.data && selectedGroup ? (
          <>
            <PluginGroup
              group={selectedGroup}
              readOnly={readOnly}
              pending={revise.isPending}
              search={catalogSearch}
              filter={activeCatalogFilter}
              sort={catalogSort}
              layout={catalogLayout}
              onRevise={reviseGroup}
              onInspect={inspectPlugin}
            />
          </>
        ) : null}

        {!readOnly && activeCatalogFilter !== 'available' && currentCordisPlugins.length ? (
          <section className="collaboration-plugin-group" aria-label="当前 插件">
            <div className="collaboration-plugin-group__section-title">
              <strong>当前 插件</strong>
              <span>{currentCordisPlugins.length} 项</span>
            </div>
            <p className="plugin-quiet-label">
              当前服务装配；本轮实际使用的插件见执行记录。变更插件组合用于新一轮执行。
            </p>
            <CatalogLayout
              layout={catalogLayout}
              surface="outlined"
              iconTone="transparent"
              density="compact"
            >
              <div
                className="collaboration-plugin-group__items collaboration-catalog-list"
                data-layout={catalogLayout}
              >
                {currentCordisPlugins.map((plugin) => (
                  <PluginCatalogRow key={plugin.id} plugin={plugin} onInspect={inspectPlugin} />
                ))}
              </div>
            </CatalogLayout>
          </section>
        ) : null}

        {plugins.data &&
        !loadingSelectedPlugins &&
        !selectedGroup &&
        (pinnedOrchestrators.length || selectedTools.length) &&
        !visiblePinnedOrchestrators.length &&
        !visibleSelectedTools.length ? (
          <p className="collaboration-plugin-group__empty">暂无匹配插件</p>
        ) : null}

        {plugins.data &&
        !plugins.data.preparing &&
        !loadingSelectedPlugins &&
        !groups.length &&
        !selectedTools.length &&
        !pinnedOrchestrators.length &&
        !currentCordisPlugins.length ? (
          <div className="collaboration-plugin-drawer__empty">
            <span>{readOnly ? '本轮没有记录到执行插件' : '暂无可调整的插件'}</span>
          </div>
        ) : null}
      </main>
      {detailPlugin ? (
        <PluginDetailPanel
          plugin={detailPlugin}
          executionRecord={readOnly}
          onClose={() => setInspecting(null)}
        />
      ) : null}
    </div>
  );
}

function PinnedOrchestrators({
  plugins,
  layout,
  onInspect
}: {
  plugins: ExecutionPluginCatalogItemView[];
  layout: CatalogLayoutMode;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  return (
    <section className="collaboration-plugin-group">
      <div className="collaboration-plugin-group__section-title">
        <strong>编排插件</strong>
        <span>本轮固定 · {plugins.length} 项</span>
      </div>
      <CatalogLayout layout={layout} surface="outlined" iconTone="transparent" density="compact">
        <div
          className="collaboration-plugin-group__items collaboration-catalog-list"
          data-layout={layout}
        >
          {plugins.map((plugin) => (
            <PluginCatalogRow key={plugin.id} plugin={plugin} onInspect={onInspect} />
          ))}
        </div>
      </CatalogLayout>
    </section>
  );
}

function runPluginIds(run?: CollaborationRunView) {
  if (!run?.plugins) return [];
  return [
    ...new Set([
      ...run.plugins.collaborationPluginIds,
      ...run.plugins.agentOverrides.flatMap((override) => override.addPluginIds)
    ])
  ].sort();
}

function selectedOrchestrators(
  catalog: CollaborationPluginCatalogView | undefined,
  selectedPluginIds: string[]
) {
  const selected = new Set(selectedPluginIds);
  return (catalog?.items ?? []).filter(
    (plugin) => selected.has(plugin.id) && plugin.contract === 'harness.orchestrator.v1'
  );
}

function AgentPicker({
  groups,
  selectedStepId,
  onSelect
}: {
  groups: CollaborationPluginGroupView[];
  selectedStepId: string;
  onSelect: (stepId: string) => void;
}) {
  return (
    <section className="collaboration-plugin-picker">
      <div className="tm-option-switch" role="tablist" aria-label="执行任务的智能体">
        {groups.map((group, index) => (
          <TextButton
            autoInsertSpace={false}
            key={group.stepId}
            htmlType="button"
            role="tab"
            aria-selected={group.stepId === selectedStepId}
            className={group.stepId === selectedStepId ? 'is-active' : undefined}
            onClick={() => onSelect(group.stepId)}
            type="text"
          >
            <span aria-hidden>{group.agentName.slice(0, 1) || index + 1}</span>
            {group.agentName}
          </TextButton>
        ))}
      </div>
    </section>
  );
}

function PluginGroup({
  group,
  readOnly,
  pending,
  search,
  filter,
  sort,
  layout,
  onRevise,
  onInspect
}: {
  group: CollaborationPluginGroupView;
  readOnly: boolean;
  pending: boolean;
  search: string;
  filter: RuntimePluginFilter;
  sort: RuntimePluginSort;
  layout: CatalogLayoutMode;
  onRevise: (
    group: CollaborationPluginGroupView,
    attachPluginIds: string[],
    detachPluginIds: string[],
    message: string
  ) => Promise<void>;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  const attached = visiblePlugins(group.catalog.items, search, sort);
  const available = visiblePlugins(group.catalog.availableItems, search, sort);
  return (
    <section className="collaboration-plugin-group">
      {filter !== 'available' ? (
        <>
          <div className="collaboration-plugin-group__section-title">
            <strong>{readOnly ? '本轮装载的插件' : '已装载插件'}</strong>
            <span>
              {readOnly
                ? '执行记录'
                : group.catalog.canRevise
                  ? '可调整'
                  : group.catalog.revisionPolicy === 'sealed'
                    ? '本轮已密封'
                    : '等待安全节点'}{' '}
              · {attached.length} 项
            </span>
          </div>
          <CatalogLayout
            layout={layout}
            surface="outlined"
            iconTone="transparent"
            density="compact"
          >
            <div
              className="collaboration-plugin-group__items collaboration-catalog-list"
              data-layout={layout}
            >
              {attached.length ? (
                attached.map((plugin) => (
                  <AttachedPlugin
                    key={plugin.id}
                    plugin={readOnly ? { ...plugin, removable: false } : plugin}
                    group={group}
                    pending={pending}
                    onRevise={onRevise}
                    onInspect={onInspect}
                  />
                ))
              ) : (
                <p className="collaboration-plugin-group__empty">
                  {search ? '暂无匹配插件' : '暂无'}
                </p>
              )}
            </div>
          </CatalogLayout>
        </>
      ) : null}

      {!readOnly && filter !== 'mounted' ? (
        <>
          <div className="collaboration-plugin-group__section-title is-available">
            <strong>{group.catalog.canRevise ? '可添加插件' : '当前 插件目录'}</strong>
            <span>{available.length} 项</span>
          </div>
          <CatalogLayout
            layout={layout}
            surface="outlined"
            iconTone="transparent"
            density="compact"
          >
            <div
              className="collaboration-plugin-group__items collaboration-catalog-list"
              data-layout={layout}
            >
              {available.length ? (
                available.map((plugin) => (
                  <AvailablePlugin
                    key={plugin.id}
                    plugin={plugin}
                    group={group}
                    pending={pending}
                    onRevise={onRevise}
                    onInspect={onInspect}
                  />
                ))
              ) : (
                <p className="collaboration-plugin-group__empty">
                  {search ? '暂无匹配插件' : '暂无'}
                </p>
              )}
            </div>
          </CatalogLayout>
        </>
      ) : null}
    </section>
  );
}

function visiblePlugins(
  plugins: ExecutionPluginCatalogItemView[],
  search: string,
  sort: RuntimePluginSort
) {
  const query = search.trim().toLocaleLowerCase();
  const visible = query
    ? plugins.filter((plugin) =>
        [plugin.name, plugin.summary, plugin.providerName, plugin.contract]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query)
      )
    : plugins;
  return sort === 'name'
    ? [...visible].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    : visible;
}

function AttachedPlugin({
  plugin,
  group,
  pending,
  onRevise,
  onInspect
}: {
  plugin: ExecutionPluginCatalogItemView;
  group: CollaborationPluginGroupView;
  pending: boolean;
  onRevise: (
    group: CollaborationPluginGroupView,
    attachPluginIds: string[],
    detachPluginIds: string[],
    message: string
  ) => Promise<void>;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  const replacements = replacementCandidates(plugin, group.catalog.availableItems);
  return (
    <PluginCatalogRow
      plugin={plugin}
      onInspect={onInspect}
      className={plugin.removable ? 'is-runtime' : ''}
      actions={
        plugin.removable ? (
          <div className="collaboration-plugin-item__actions">
            <AntSelect
              aria-label={`替换${plugin.name}`}
              value=""
              disabled={!group.catalog.canRevise || pending || replacements.length === 0}
              onChange={(selectedValue) => {
                const next = replacements.find((candidate) => candidate.id === selectedValue);
                if (next) {
                  void onRevise(
                    group,
                    [next.id],
                    [plugin.id],
                    `已将“${plugin.name}”替换为“${next.name}”`
                  );
                }
              }}
              options={[
                {
                  value: '',
                  disabled: true,
                  label: <>{replacements.length ? '替换为…' : '暂无可替换插件'}</>
                },
                ...replacements.map((candidate) => ({
                  value: String(candidate.id),
                  label: <>{candidate.name}</>
                }))
              ]}
            />
            <ConfirmActionButton
              htmlType="button"
              className="plugin-quiet-action"
              disabled={!group.catalog.canRevise || pending}
              onConfirm={() =>
                onRevise(
                  group,
                  [],
                  [plugin.id],
                  `“${plugin.name}”的变更已提交，生效与清理状态见执行记录`
                )
              }
              type="text"
            >
              移除
            </ConfirmActionButton>
          </div>
        ) : undefined
      }
    />
  );
}

function AvailablePlugin({
  plugin,
  group,
  pending,
  onRevise,
  onInspect
}: {
  plugin: ExecutionPluginCatalogItemView;
  group: CollaborationPluginGroupView;
  pending: boolean;
  onRevise: (
    group: CollaborationPluginGroupView,
    attachPluginIds: string[],
    detachPluginIds: string[],
    message: string
  ) => Promise<void>;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  const canConfigure = Boolean(onInspect && pluginSupportsConfiguration(plugin));
  return (
    <PluginCatalogRow
      plugin={plugin}
      onInspect={onInspect}
      className="is-available"
      actions={
        <div className="plugin-combination-choice-actions">
          {canConfigure ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="plugin-quiet-action"
              aria-label={`配置插件 ${plugin.name}`}
              onClick={() => onInspect?.(plugin)}
              type="text"
            >
              配置
            </TextButton>
          ) : null}
          {plugin.selectable ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="plugin-quiet-action"
              disabled={!group.catalog.canRevise || pending}
              onClick={() =>
                void onRevise(
                  group,
                  [plugin.id],
                  [],
                  `“${plugin.name}”的变更已提交，生效状态见执行记录`
                )
              }
              type="text"
            >
              添加
            </TextButton>
          ) : !canConfigure ? (
            <span className="plugin-combination-unavailable" aria-label="不可用" title="不可用">
              <Ban size={16} aria-hidden />
            </span>
          ) : null}
        </div>
      }
    />
  );
}

function PluginCatalogRow({
  plugin,
  onInspect,
  className = '',
  actions
}: {
  plugin: ExecutionPluginCatalogItemView;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <article className={`collaboration-plugin-item ${className}`.trim()}>
      <CatalogItem
        item={executionPluginCatalogItemData(plugin)}
        interactionRole="button"
        ariaLabel={`查看插件 ${plugin.name}`}
        onOpen={onInspect ? () => onInspect(plugin) : undefined}
        actions={actions}
      />
    </article>
  );
}

function replacementCandidates(
  current: ExecutionPluginCatalogItemView,
  available: ExecutionPluginCatalogItemView[]
) {
  return available.filter(
    (candidate) =>
      candidate.availability === 'ready' &&
      candidate.selectable &&
      candidate.contract === current.contract
  );
}
