import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import type {
  CollaborationPluginCatalogView,
  CollaborationPluginGroupView,
  CollaborationRunView,
  ExecutionPluginCatalogItemView
} from '@keeco/shared/api';
import { useCollaborationPluginCatalog } from '@keeco/shared/hooks';
import {
  useCollaborationPlugins,
  useReviseCollaborationPlugins
} from '@keeco/plugins/sessions/client/hooks/collaboration';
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
import { Ban } from 'lucide-react';
import { SpectrumIcon } from '@keeco/shared/icons/SpectrumIcon';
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <Modal
      className="plugin-combination-modal collaboration-plugin-modal"
      rootClassName="plugin-combination-modal-root"
      title={
        <div className="plugin-combination-modal__title">
          <span className="plugin-combination-modal__mark">
            <SpectrumIcon name="plugin" size={19} />
          </span>
          <span>
            <strong>{interfaceCopy('当前任务的插件')}</strong>
            <small>{interfaceCopy('管理本轮执行使用的工具与能力')}</small>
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
          <span>{interfaceCopy('个人配置仅供自己使用')}</span>
          <Button color="primary" onClick={onClose}>
            {interfaceCopy('完成')}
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
            <span>{interfaceCopy('执行任务的智能体')}</span>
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
                  {interfaceCopy('恢复上一个组合')}
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {revise.error ? (
          <Alert type="warning" showIcon title={interfaceCopy('插件列表已更新，请重试')} />
        ) : null}
        {plugins.error ? (
          <Alert type="warning" showIcon title={interfaceCopy('执行步骤插件加载失败')} />
        ) : null}
        {catalog.error && selectedRunPluginIds.length ? (
          <Alert type="warning" showIcon title={interfaceCopy('编排插件加载失败')} />
        ) : null}

        {plugins.data && (selectedGroup || pinnedOrchestrators.length || selectedTools.length) ? (
          <CatalogBrowseControls
            searchLabel="搜索本轮插件"
            searchPlaceholder={interfaceCopy('搜索插件名称、说明或提供方')}
            searchValue={catalogSearch}
            onSearchChange={setCatalogSearch}
            filterLabel="本轮插件范围"
            options={[
              { value: 'all', label: interfaceCopy('全部插件') },
              { value: 'mounted', label: interfaceCopy('已装载') },
              ...(!readOnly
                ? [{ value: 'available' as const, label: interfaceCopy('可添加') }]
                : [])
            ]}
            value={activeCatalogFilter}
            onFilterChange={setCatalogFilter}
            searchActions={
              <CatalogViewControls
                label={interfaceCopy('本轮插件')}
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
        ) : null}

        {visiblePinnedOrchestrators.length ? (
          <PinnedOrchestrators
            plugins={visiblePinnedOrchestrators}
            layout={catalogLayout}
            onInspect={inspectPlugin}
          />
        ) : null}

        {visibleSelectedTools.length ? (
          <section
            className="collaboration-plugin-group"
            aria-label={interfaceCopy('本轮选择的插件')}
          >
            <div className="collaboration-plugin-group__section-title">
              <strong>{interfaceCopy('本轮选择的插件')}</strong>
              <span>
                {visibleSelectedTools.length}
                {interfaceCopy(' 项')}
              </span>
            </div>
            <p className="plugin-quiet-label">
              {interfaceCopy('随本轮任务提交，实际使用情况见调用记录。')}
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
                {visibleSelectedTools.map((plugin) => (
                  <PluginCatalogRow key={plugin.id} plugin={plugin} onInspect={inspectPlugin} />
                ))}
              </div>
            </CatalogLayout>
          </section>
        ) : null}

        {loadingSelectedPlugins ? (
          <div className="collaboration-plugin-drawer__loading">
            {interfaceCopy('正在加载插件…')}
          </div>
        ) : null}

        {plugins.data?.preparing && !loadingSelectedPlugins && !pinnedOrchestrators.length ? (
          <div className="collaboration-plugin-drawer__loading">
            {interfaceCopy('正在准备编排…')}
          </div>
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
          <section className="collaboration-plugin-group" aria-label={interfaceCopy('当前 插件')}>
            <div className="collaboration-plugin-group__section-title">
              <strong>{interfaceCopy('当前 插件')}</strong>
              <span>
                {currentCordisPlugins.length}
                {interfaceCopy(' 项')}
              </span>
            </div>
            <p className="plugin-quiet-label">{interfaceCopy('插件组合变更用于下一轮任务。')}</p>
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
          <StatusNotice as="p" tone="neutral" className="collaboration-plugin-group__empty">
            {interfaceCopy('暂无匹配插件')}
          </StatusNotice>
        ) : null}

        {plugins.data &&
        !plugins.data.preparing &&
        !loadingSelectedPlugins &&
        !groups.length &&
        !selectedTools.length &&
        !pinnedOrchestrators.length &&
        !currentCordisPlugins.length ? (
          <div className="collaboration-plugin-drawer__empty">
            <StatusNotice as="span" tone="neutral">
              {readOnly
                ? interfaceCopy('本轮没有记录到执行插件')
                : interfaceCopy('暂无可调整的插件')}
            </StatusNotice>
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section className="collaboration-plugin-group">
      <div className="collaboration-plugin-group__section-title">
        <strong>{interfaceCopy('编排插件')}</strong>
        <span>
          {interfaceCopy('本轮固定 · ')}
          {plugins.length}
          {interfaceCopy(' 项')}
        </span>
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section className="collaboration-plugin-picker">
      <div
        className="tm-option-switch"
        role="tablist"
        aria-label={interfaceCopy('执行任务的智能体')}
      >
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const attached = visiblePlugins(group.catalog.items, search, sort);
  const available = visiblePlugins(group.catalog.availableItems, search, sort);
  return (
    <section className="collaboration-plugin-group">
      {filter !== 'available' ? (
        <>
          <div className="collaboration-plugin-group__section-title">
            <strong>
              {readOnly ? interfaceCopy('本轮装载的插件') : interfaceCopy('已装载插件')}
            </strong>
            <span>
              {readOnly
                ? interfaceCopy('执行记录')
                : group.catalog.canRevise
                  ? interfaceCopy('可调整')
                  : group.catalog.revisionPolicy === 'sealed'
                    ? interfaceCopy('本轮已密封')
                    : interfaceCopy('等待安全节点')}{' '}
              · {attached.length}
              {interfaceCopy(' 项')}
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
                <StatusNotice as="p" tone="neutral" className="collaboration-plugin-group__empty">
                  {search ? interfaceCopy('暂无匹配插件') : interfaceCopy('暂无')}
                </StatusNotice>
              )}
            </div>
          </CatalogLayout>
        </>
      ) : null}

      {!readOnly && filter !== 'mounted' ? (
        <>
          <div className="collaboration-plugin-group__section-title is-available">
            <strong>
              {group.catalog.canRevise
                ? interfaceCopy('可添加插件')
                : interfaceCopy('当前 插件目录')}
            </strong>
            <span>
              {available.length}
              {interfaceCopy(' 项')}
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
                <StatusNotice as="p" tone="neutral" className="collaboration-plugin-group__empty">
                  {search ? interfaceCopy('暂无匹配插件') : interfaceCopy('暂无')}
                </StatusNotice>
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
    ? [...visible].sort((a, b) => a.name.localeCompare(b.name, interfaceLocale()))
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
              aria-label={interfaceCopy('替换{{v0}}', { v0: plugin.name })}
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
                  label: (
                    <>
                      {replacements.length
                        ? interfaceCopy('替换为…')
                        : interfaceCopy('暂无可替换插件')}
                    </>
                  )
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
              {interfaceCopy('移除')}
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const canInspectConfiguration = Boolean(onInspect && pluginSupportsConfiguration(plugin));
  return (
    <PluginCatalogRow
      plugin={plugin}
      onInspect={onInspect}
      className="is-available"
      actions={
        <div className="plugin-combination-choice-actions">
          {canInspectConfiguration ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="plugin-quiet-action"
              aria-label={interfaceCopy('查看{{v0}}配置状态', { v0: plugin.name })}
              onClick={() => onInspect?.(plugin)}
              type="text"
            >
              {interfaceCopy('配置状态')}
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
              {interfaceCopy('添加')}
            </TextButton>
          ) : !canInspectConfiguration ? (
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
