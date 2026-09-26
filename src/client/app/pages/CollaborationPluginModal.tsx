import { Alert, Button, Modal } from 'antd';
import { Ban, Plug } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  CollaborationPluginCatalogView,
  CollaborationPluginGroupView,
  CollaborationRunView,
  ExecutionPluginCatalogItemView
} from '@tlaic/shared/api';
import {
  useCollaborationPluginCatalog,
  useCollaborationPlugins,
  useReviseCollaborationPlugins
} from '@tlaic/shared/hooks';
import { useResponsiveModalWidth } from '@tlaic/shared/ui';
import { CommunityProductCard, executionItemToDisplay } from '@tlaic/shared/pluginMarket';
import { PluginDetailPanel } from './PluginDetailDrawer';
import { ExecutionPluginFacts } from './pluginPresentation';
import { pluginSupportsConfiguration } from './pluginConfigurationPresentation';
import './CollaborationPluginModal.css';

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
  const modalWidth = useResponsiveModalWidth('min(960px, 88vw)');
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
            <strong>本次协作的插件</strong>
            <small>管理本轮协作的工具与能力</small>
          </span>
        </div>
      }
      open={open}
      width={modalWidth}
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
  const inspectPlugin = onInspectPlugin ?? setInspecting;
  const readOnly = run?.presentation?.lifecycle === 'terminal';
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
            <span>协作智能体</span>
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

        {pinnedOrchestrators.length ? (
          <PinnedOrchestrators plugins={pinnedOrchestrators} onInspect={inspectPlugin} />
        ) : null}

        {selectedTools.length ? (
          <section className="collaboration-plugin-group" aria-label="本轮选择的插件">
            <div className="collaboration-plugin-group__section-title">
              <strong>本轮选择的插件</strong>
              <span>{selectedTools.length} 项</span>
            </div>
            <p className="plugin-quiet-label">随本轮任务提交，实际使用情况见调用记录。</p>
            <div className="collaboration-plugin-group__items">
              {selectedTools.map((plugin) => (
                <article key={plugin.id} className="collaboration-plugin-item">
                  <PluginInspectButton plugin={plugin} onInspect={inspectPlugin} />
                </article>
              ))}
            </div>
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
              onRevise={reviseGroup}
              onInspect={inspectPlugin}
            />
          </>
        ) : null}

        {plugins.data &&
        !plugins.data.preparing &&
        !loadingSelectedPlugins &&
        !groups.length &&
        !selectedTools.length &&
        !pinnedOrchestrators.length ? (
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
  onInspect
}: {
  plugins: ExecutionPluginCatalogItemView[];
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  return (
    <section className="collaboration-plugin-group">
      <div className="collaboration-plugin-group__section-title">
        <strong>编排插件</strong>
        <span>本轮固定 · {plugins.length} 项</span>
      </div>
      <div className="collaboration-plugin-group__items">
        {plugins.map((plugin) => (
          <article key={plugin.id} className="collaboration-plugin-item">
            <PluginInspectButton plugin={plugin} onInspect={onInspect} />
          </article>
        ))}
      </div>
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
      <div className="tm-option-switch" role="tablist" aria-label="协作智能体">
        {groups.map((group, index) => (
          <button
            key={group.stepId}
            type="button"
            role="tab"
            aria-selected={group.stepId === selectedStepId}
            className={group.stepId === selectedStepId ? 'is-active' : undefined}
            onClick={() => onSelect(group.stepId)}
          >
            <span aria-hidden>{group.agentName.slice(0, 1) || index + 1}</span>
            {group.agentName}
          </button>
        ))}
      </div>
    </section>
  );
}

function PluginGroup({
  group,
  readOnly,
  pending,
  onRevise,
  onInspect
}: {
  group: CollaborationPluginGroupView;
  readOnly: boolean;
  pending: boolean;
  onRevise: (
    group: CollaborationPluginGroupView,
    attachPluginIds: string[],
    detachPluginIds: string[],
    message: string
  ) => Promise<void>;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  return (
    <section className="collaboration-plugin-group">
      <div className="collaboration-plugin-group__section-title">
        <strong>{readOnly ? '本轮装载的插件' : '已装载插件'}</strong>
        <span>
          {readOnly ? '执行记录' : group.catalog.canRevise ? '可调整' : '等待安全节点'} ·{' '}
          {group.catalog.items.length} 项
        </span>
      </div>
      <div className="collaboration-plugin-group__items">
        {group.catalog.items.length ? (
          group.catalog.items.map((plugin) => (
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
          <p className="collaboration-plugin-group__empty">暂无</p>
        )}
      </div>

      {!readOnly ? (
        <>
          <div className="collaboration-plugin-group__section-title is-available">
            <strong>可添加插件</strong>
            <span>{group.catalog.availableItems.length} 项</span>
          </div>
          <div className="collaboration-plugin-group__items">
            {group.catalog.availableItems.length ? (
              group.catalog.availableItems.map((plugin) => (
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
              <p className="collaboration-plugin-group__empty">暂无</p>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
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
    <article className={`collaboration-plugin-item${plugin.removable ? ' is-runtime' : ''}`}>
      <PluginInspectButton plugin={plugin} onInspect={onInspect} />
      {plugin.removable ? (
        <div className="collaboration-plugin-item__actions">
          <select
            aria-label={`替换${plugin.name}`}
            value=""
            disabled={!group.catalog.canRevise || pending || replacements.length === 0}
            onChange={(event) => {
              const next = replacements.find((candidate) => candidate.id === event.target.value);
              if (next) {
                void onRevise(
                  group,
                  [next.id],
                  [plugin.id],
                  `已将“${plugin.name}”替换为“${next.name}”`
                );
              }
            }}
          >
            <option value="" disabled>
              {replacements.length ? '替换为…' : '暂无可替换插件'}
            </option>
            {replacements.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="plugin-quiet-action"
            disabled={!group.catalog.canRevise || pending}
            onClick={() =>
              void onRevise(
                group,
                [],
                [plugin.id],
                `“${plugin.name}”的变更已提交，生效与清理状态见执行记录`
              )
            }
          >
            移除
          </button>
        </div>
      ) : null}
    </article>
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
    <article className="collaboration-plugin-item is-available">
      <PluginInspectButton plugin={plugin} onInspect={onInspect} />
      <div className="plugin-combination-choice-actions">
        {canConfigure ? (
          <button
            type="button"
            className="plugin-quiet-action"
            aria-label={`配置插件 ${plugin.name}`}
            onClick={() => onInspect?.(plugin)}
          >
            配置
          </button>
        ) : null}
        {plugin.selectable ? (
          <button
            type="button"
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
          >
            添加
          </button>
        ) : !canConfigure ? (
          <span className="plugin-combination-unavailable" aria-label="不可用" title="不可用">
            <Ban size={16} aria-hidden />
          </span>
        ) : null}
      </div>
    </article>
  );
}

function PluginInspectButton({
  plugin,
  onInspect
}: {
  plugin: ExecutionPluginCatalogItemView;
  onInspect?: (plugin: ExecutionPluginCatalogItemView) => void;
}) {
  return (
    <div className="collaboration-plugin-item-inspect lk-plugin">
      <CommunityProductCard
        document={executionItemToDisplay(plugin)}
        ariaLabel={`查看插件 ${plugin.name}`}
        onOpen={onInspect ? () => onInspect(plugin) : undefined}
      />
      <ExecutionPluginFacts plugin={plugin} />
    </div>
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
