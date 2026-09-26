import { App, Button, Drawer, Empty, Grid, Space, Tag, Typography } from 'antd';
import { Code2, Compass, GitBranch, Puzzle, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AgentSpec,
  PluginBinding,
  DependencyRequirement
} from '@tlaic/shared/agent-lifecycle';
import type { AgentPluginView, TenantSkillView } from '@tlaic/shared/api';
import { useBindAgentWorkflow, useUnbindAgentWorkflow, useWorkflows } from '@tlaic/shared/hooks';
import { applyConversationalPluginBindings } from '../model/conversationalTemplate';
import { WorkflowPickerDrawer } from './WorkflowPickerDrawer';
import { PluginCompositionSelector, PluginIdentity, PluginStatus } from '../../../pluginMarket';

const { Text } = Typography;

export type PluginSource = 'plugin' | 'skill';
type PickerSource = 'owned' | 'market';

const WORKFLOW_STORAGE_PREFIX = 'tlaic.agent-studio.workflow:';

export interface PluginConfigSectionProps {
  spec: AgentSpec;
  tenantId: string;
  /** Temporary storage key used only before a new Agent exists. */
  studioStorageKey: string;
  currentAgentId?: string;
  /** Canonical server-side relation for an existing Agent. */
  boundWorkflowId?: string;
  plugins: AgentPluginView[];
  skills: TenantSkillView[];
  pluginsLoading?: boolean;
  skillsLoading?: boolean;
  disabled?: boolean;
  workflowEditorHref?: (workflowId?: string) => string;
  /** Hide workflow bind row (sandbox-package Workspace). */
  hideWorkflow?: boolean;
  /** Hide the section heading when embedded in another configuration card. */
  hideHeader?: boolean;
  /** Compact tiles for wide pages; rows stay the workbench sidebar layout. */
  layout?: 'rows' | 'tiles' | 'compact';
  /** Limit the embedded section to specific source types. */
  sources?: PluginSource[];
  /** Host-owned layout for OCI variable rows: name on the left, picker actions on the right. */
  renderVariableRows?: (helpers: {
    actions: (source: PluginSource) => ReactNode;
    selected: (source: PluginSource) => ReactNode;
  }) => ReactNode;
  onPluginCatalogRequest: (source: PluginSource) => void;
  onChange: (spec: AgentSpec) => void;
}

export function readStoredWorkflowId(studioStorageKey: string) {
  if (typeof window === 'undefined') return undefined;
  try {
    return (
      localStorage.getItem(`${WORKFLOW_STORAGE_PREFIX}${studioStorageKey}`)?.trim() || undefined
    );
  } catch {
    return undefined;
  }
}

export function writeStoredWorkflowId(studioStorageKey: string, workflowId?: string) {
  if (typeof window === 'undefined') return;
  try {
    const key = `${WORKFLOW_STORAGE_PREFIX}${studioStorageKey}`;
    if (!workflowId) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, workflowId);
  } catch {
    // ignore quota / private mode
  }
}

function normalizeDependencyId(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function bindingIdFor(kind: PluginSource, projectId: string) {
  const base = normalizeDependencyId(`${kind}-${projectId}`);
  return base || `${kind}-binding`;
}

function selectedPluginIds(spec: AgentSpec, kind: PluginSource) {
  if (kind === 'skill') {
    return spec.dependencyRequirements
      .filter((dependency) => dependency.kind === 'skill')
      .map((dependency) => dependency.id);
  }
  const prefix = `${kind}-`;
  return spec.pluginBindings
    .filter((binding) => binding.id.startsWith(prefix))
    .map((binding) => binding.pluginDependencyId);
}

interface PluginCatalogResource {
  projectId: string;
  dependencyId: string;
  name: string;
  description: string;
  operations: string[];
  revisionDigest?: string;
  available: boolean;
  catalogSource?: 'tenant' | 'platform';
  plugin?: AgentPluginView;
}

function pluginResource(item: AgentPluginView): PluginCatalogResource {
  return {
    projectId: `${item.installationHandle}:${item.componentKey}`,
    dependencyId: item.pluginKey,
    name: `${item.displayName} · ${item.componentKey}`,
    description: item.description,
    operations: item.operations,
    revisionDigest: item.definitionRevisionDigest,
    available: Boolean(item.projectionDigest && item.definitionRevisionDigest),
    plugin: item
  };
}

function skillResource(item: TenantSkillView): PluginCatalogResource {
  return {
    projectId: item.id,
    dependencyId: item.id,
    name: item.name,
    description: item.description,
    operations: item.operations ?? [],
    revisionDigest: item.latestPublicationDigest,
    available:
      item.status === 'active' &&
      item.latestRevisionStatus === 'ready' &&
      !item.latestRevisionRevoked &&
      Boolean(item.latestPublicationDigest),
    catalogSource: item.catalogSource
  };
}

function applySkillSelection(
  spec: AgentSpec,
  selectedIds: string[],
  projects: PluginCatalogResource[]
): AgentSpec {
  const selected = selectedIds.flatMap((id) => {
    const project = projects.find((candidate) => candidate.projectId === id);
    const existing = spec.dependencyRequirements.find(
      (dependency) => dependency.kind === 'skill' && dependency.id === id
    );
    if (existing) return [existing];
    return project?.available && project.revisionDigest
      ? [{ id: project.projectId, kind: 'skill' as const, revisionDigest: project.revisionDigest }]
      : [];
  });
  // Older drafts represented Skills as plugin tools. Drop that invalid binding
  // when the user changes the Skill selection; Skills are instruction pins.
  const legacyBindings = spec.pluginBindings.filter((binding) => binding.id.startsWith('skill-'));
  const legacyIds = new Set(legacyBindings.map((binding) => binding.pluginDependencyId));
  return applyConversationalPluginBindings({
    ...spec,
    pluginBindings: spec.pluginBindings.filter((binding) => !binding.id.startsWith('skill-')),
    dependencyRequirements: [
      ...spec.dependencyRequirements.filter(
        (dependency) =>
          dependency.kind !== 'skill' &&
          !(dependency.kind === 'plugin' && legacyIds.has(dependency.id))
      ),
      ...selected
    ]
  });
}

function projectByDependencyId(projects: PluginCatalogResource[], dependencyId: string) {
  return projects.find(
    (project) =>
      project.projectId === dependencyId ||
      project.projectId.toLowerCase() === dependencyId ||
      normalizeDependencyId(project.projectId) === dependencyId ||
      project.dependencyId === dependencyId
  );
}

function pluginDisplayName(
  kind: PluginSource,
  dependencyId: string,
  project?: PluginCatalogResource
) {
  if (project?.name.trim()) return project.name;
  if (dependencyId.trim().toLowerCase() === 'memory') return '记忆（KeeCoMem）';
  return kind === 'plugin' ? '已配置插件' : '已配置技能';
}

function applyPluginSelection(
  spec: AgentSpec,
  kind: PluginSource,
  selectedIds: string[],
  projects: PluginCatalogResource[]
): AgentSpec {
  const otherBindings = spec.pluginBindings.filter((binding) => !binding.id.startsWith(`${kind}-`));
  const nextBindings: PluginBinding[] = [...otherBindings];
  const nextPluginDeps: DependencyRequirement[] = [];

  for (const binding of otherBindings) {
    const existing = spec.dependencyRequirements.find(
      (dependency) => dependency.kind === 'plugin' && dependency.id === binding.pluginDependencyId
    );
    if (existing && !nextPluginDeps.some((dependency) => dependency.id === existing.id)) {
      nextPluginDeps.push(existing);
    }
  }

  for (const projectId of selectedIds) {
    const project =
      projectByDependencyId(projects, projectId) ??
      projects.find((item) => item.projectId === projectId);
    const revisionDigest = project?.revisionDigest;
    if (!project || !revisionDigest || !project.available) continue;
    const dependencyId = project.dependencyId;
    const id = bindingIdFor(kind, dependencyId);
    if (!nextBindings.some((binding) => binding.id === id)) {
      nextBindings.push({
        id,
        pluginDependencyId: dependencyId,
        operations: project.operations.length ? [...project.operations] : ['invoke']
      });
    }
    if (!nextPluginDeps.some((dependency) => dependency.id === dependencyId)) {
      nextPluginDeps.push({
        id: dependencyId,
        kind: 'plugin',
        revisionDigest
      });
    }
    const installationHandle = project.plugin?.installationHandle.trim();
    const projectionDigest = project.plugin?.projectionDigest.trim();
    if (
      installationHandle &&
      projectionDigest &&
      !nextPluginDeps.some((dependency) => dependency.id === installationHandle)
    ) {
      nextPluginDeps.push({
        id: installationHandle,
        kind: 'plugin',
        revisionDigest: projectionDigest
      });
    }
  }

  const next = {
    ...spec,
    pluginBindings: nextBindings,
    dependencyRequirements: [
      ...spec.dependencyRequirements.filter((dependency) => dependency.kind !== 'plugin'),
      ...nextPluginDeps
    ]
  };
  return applyConversationalPluginBindings(
    next,
    projects.map((project) => ({
      bindingId: bindingIdFor(kind, project.dependencyId),
      name: project.name,
      description: project.description
    }))
  );
}

function removePlugin(spec: AgentSpec, bindingId: string): AgentSpec {
  const removed = spec.pluginBindings.find((binding) => binding.id === bindingId);
  const pluginBindings = spec.pluginBindings.filter((binding) => binding.id !== bindingId);
  const stillUsed = pluginBindings.some(
    (binding) => binding.pluginDependencyId === removed?.pluginDependencyId
  );
  return applyConversationalPluginBindings({
    ...spec,
    pluginBindings,
    dependencyRequirements: spec.dependencyRequirements.filter(
      (dependency) =>
        !(
          !stillUsed &&
          dependency.kind === 'plugin' &&
          dependency.id === removed?.pluginDependencyId
        )
    )
  });
}

export function PluginConfigSection({
  spec,
  tenantId,
  studioStorageKey,
  currentAgentId,
  boundWorkflowId,
  plugins,
  skills,
  pluginsLoading,
  skillsLoading,
  disabled,
  workflowEditorHref,
  hideWorkflow = false,
  hideHeader = false,
  layout = 'rows',
  sources = ['plugin', 'skill'],
  renderVariableRows,
  onPluginCatalogRequest,
  onChange
}: PluginConfigSectionProps) {
  const { message } = App.useApp();
  const screens = Grid.useBreakpoint();
  const [picker, setPicker] = useState<{ kind: PluginSource; source: PickerSource }>();
  const [workflowPickerOpen, setWorkflowPickerOpen] = useState(false);
  const [marketComposerOpen, setMarketComposerOpen] = useState(false);
  const marketComposerTrigger = useRef<HTMLButtonElement>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | undefined>(() =>
    currentAgentId ? boundWorkflowId?.trim() || undefined : readStoredWorkflowId(studioStorageKey)
  );
  const workflowsQuery = useWorkflows({ enabled: !hideWorkflow && workflowPickerOpen });
  const bindWorkflow = useBindAgentWorkflow();
  const unbindWorkflow = useUnbindAgentWorkflow();
  const workflowMutationPending = bindWorkflow.isPending || unbindWorkflow.isPending;

  useEffect(() => {
    if (currentAgentId) {
      writeStoredWorkflowId(studioStorageKey, undefined);
      setSelectedWorkflowId(boundWorkflowId?.trim() || undefined);
      return;
    }
    setSelectedWorkflowId(readStoredWorkflowId(studioStorageKey));
  }, [boundWorkflowId, currentAgentId, studioStorageKey]);

  const selectedPackagePluginIds = useMemo(() => selectedPluginIds(spec, 'plugin'), [spec]);
  const skillIds = useMemo(() => selectedPluginIds(spec, 'skill'), [spec]);
  const allPluginProjects = useMemo(() => plugins.map(pluginResource), [plugins]);
  const pluginProjects = useMemo(
    () =>
      allPluginProjects.filter(
        (item) => item.plugin?.protocol === 'mcp' || item.plugin?.protocol === 'builtin'
      ),
    [allPluginProjects]
  );
  const skillProjects = useMemo(() => skills.map(skillResource), [skills]);

  const pickerProjects = useMemo(() => {
    const projects = picker?.kind === 'plugin' ? pluginProjects : skillProjects;
    if (!picker || picker.kind === 'plugin') return projects;
    return projects.filter((project) =>
      picker.source === 'market'
        ? project.catalogSource === 'platform'
        : project.catalogSource !== 'platform'
    );
  }, [picker, pluginProjects, skillProjects]);
  const pickerLoading = picker?.kind === 'plugin' ? pluginsLoading : skillsLoading;
  const selectedInPicker = picker?.kind === 'plugin' ? selectedPackagePluginIds : skillIds;
  const workflows = Array.isArray(workflowsQuery.data) ? workflowsQuery.data : [];

  const selectedWorkflow = useMemo(
    () => workflows.find((workflow) => workflow.id === selectedWorkflowId),
    [selectedWorkflowId, workflows]
  );

  function openPicker(kind: PluginSource, source: PickerSource) {
    if (disabled) return;
    onPluginCatalogRequest(kind);
    setPicker({ kind, source });
  }

  function selectWorkflow(workflowId: string) {
    const previous = selectedWorkflowId;
    setSelectedWorkflowId(workflowId);
    if (!currentAgentId) {
      writeStoredWorkflowId(studioStorageKey, workflowId);
    }
    if (currentAgentId) {
      void bindWorkflow.mutateAsync({ agentId: currentAgentId, workflowId }).catch(() => {
        setSelectedWorkflowId(previous);
        void message.error('绑定工作流失败');
      });
    }
  }

  function clearWorkflow() {
    const previous = selectedWorkflowId;
    setSelectedWorkflowId(undefined);
    if (!currentAgentId) {
      writeStoredWorkflowId(studioStorageKey, undefined);
    }
    if (currentAgentId) {
      void unbindWorkflow.mutateAsync({ agentId: currentAgentId }).catch(() => {
        setSelectedWorkflowId(previous);
        void message.error('解除工作流绑定失败');
      });
    }
  }

  function toggleProject(project: PluginCatalogResource) {
    if (!picker) return;
    if (!project.revisionDigest || !project.available) {
      void message.warning('该插件还没有可用版本');
      return;
    }
    const dependencyId = picker.kind === 'skill' ? project.projectId : project.dependencyId;
    const current = picker.kind === 'plugin' ? selectedPackagePluginIds : skillIds;
    const next = current.includes(dependencyId)
      ? current.filter((id) => id !== dependencyId)
      : [...current, dependencyId];
    onChange(
      picker.kind === 'skill'
        ? applySkillSelection(spec, next, skillProjects)
        : applyPluginSelection(spec, 'plugin', next, pluginProjects)
    );
  }

  function renderSelected(
    kind: PluginSource,
    projects: PluginCatalogResource[],
    options?: { empty?: boolean; emptyLabel?: string; label?: 'name' | 'id' }
  ) {
    if (kind === 'skill') {
      const dependencies = spec.dependencyRequirements.filter((item) => item.kind === 'skill');
      if (dependencies.length === 0) {
        if (options?.empty === false) return null;
        return (
          <Text type="secondary" className="agent-plugin-empty">
            {options?.emptyLabel ?? '尚未添加技能'}
          </Text>
        );
      }
      return (
        <Space wrap size={[6, 6]} className="agent-plugin-selected">
          {dependencies.map((dependency) => {
            const project = projectByDependencyId(projects, dependency.id);
            return (
              <Tag
                key={dependency.id}
                color="purple"
                closable={!disabled}
                title={dependency.id}
                onClose={() =>
                  onChange(
                    applySkillSelection(
                      spec,
                      skillIds.filter((id) => id !== dependency.id),
                      skillProjects
                    )
                  )
                }
              >
                {options?.label === 'id'
                  ? dependency.id
                  : pluginDisplayName('skill', dependency.id, project)}
              </Tag>
            );
          })}
        </Space>
      );
    }
    const bindings = spec.pluginBindings.filter((binding) => binding.id.startsWith(`${kind}-`));
    if (bindings.length === 0) {
      if (options?.empty === false) return null;
      return (
        <Text type="secondary" className="agent-plugin-empty">
          {options?.emptyLabel ?? (kind === 'plugin' ? '尚未添加插件' : '尚未添加技能')}
        </Text>
      );
    }
    return (
      <Space wrap size={[6, 6]} className="agent-plugin-selected">
        {bindings.map((binding) => {
          const project = projectByDependencyId(projects, binding.pluginDependencyId);
          return (
            <Tag
              key={binding.id}
              color={kind === 'plugin' ? 'blue' : 'purple'}
              closable={!disabled}
              title={binding.pluginDependencyId}
              onClose={() => onChange(removePlugin(spec, binding.id))}
            >
              {options?.label === 'id'
                ? binding.pluginDependencyId
                : pluginDisplayName(kind, binding.pluginDependencyId, project)}
            </Tag>
          );
        })}
      </Space>
    );
  }

  function renderPluginActions(kind: PluginSource, size?: 'small') {
    if (kind === 'plugin') {
      return (
        <div className="agent-plugin-actions">
          <Button
            size={size}
            disabled={disabled}
            icon={<Compass size={14} />}
            onClick={() => openPicker(kind, 'owned')}
          >
            选择已安装插件
          </Button>
        </div>
      );
    }
    return (
      <div className="agent-plugin-actions">
        <Button
          size={size}
          disabled={disabled}
          icon={<Code2 size={14} />}
          onClick={() => openPicker(kind, 'owned')}
        >
          自建技能
        </Button>
        <Button
          size={size}
          disabled={disabled}
          icon={<Compass size={14} />}
          onClick={() => openPicker(kind, 'market')}
        >
          技能市场
        </Button>
      </div>
    );
  }

  function renderPluginSource(kind: PluginSource) {
    const projects = kind === 'plugin' ? allPluginProjects : skillProjects;
    const Icon = kind === 'plugin' ? Puzzle : Sparkles;
    const title = kind === 'plugin' ? '插件' : '技能';
    const description =
      kind === 'plugin' ? '让智能体调用外部插件来实现复杂功能' : '为智能体提供专项技能指令';
    if (layout === 'compact') {
      return (
        <div className="agent-plugin-compact-row" key={kind}>
          <div className="agent-plugin-compact-copy">
            <strong>{title}</strong>
            {renderSelected(kind, projects, { empty: false })}
          </div>
          {renderPluginActions(kind, 'small')}
        </div>
      );
    }
    if (layout === 'tiles') {
      return (
        <article className="agent-plugin-tile" key={kind}>
          <header className="agent-plugin-tile-header">
            <span className="agent-plugin-row-icon" aria-hidden>
              <Icon size={16} />
            </span>
            <div className="agent-plugin-row-copy">
              <strong>{title}</strong>
              <Text type="secondary">{description}</Text>
            </div>
          </header>
          {renderSelected(kind, projects)}
          {renderPluginActions(kind)}
        </article>
      );
    }
    return (
      <div className="agent-plugin-row" key={kind}>
        <span className="agent-plugin-row-icon" aria-hidden>
          <Icon size={16} />
        </span>
        <div className="agent-plugin-row-copy">
          <strong>{kind === 'plugin' ? '添加插件' : '添加技能'}</strong>
          <Text type="secondary">{description}</Text>
          {renderSelected(kind, projects)}
        </div>
        {renderPluginActions(kind)}
      </div>
    );
  }

  return (
    <section
      className={
        layout === 'tiles'
          ? 'agent-plugin-config is-tiles'
          : layout === 'compact'
            ? 'agent-plugin-config is-compact'
            : 'agent-plugin-config'
      }
      aria-label="插件配置"
    >
      {hideHeader ? null : (
        <header className="agent-plugin-config-header">
          <Text strong>插件配置</Text>
        </header>
      )}

      {hideWorkflow ? null : (
        <div className="agent-plugin-row">
          <span className="agent-plugin-row-icon" aria-hidden>
            <GitBranch size={16} />
          </span>
          <div className="agent-plugin-row-copy">
            <strong>添加工作流</strong>
            <Text type="secondary">让智能体调用工作流实现复杂功能，仅支持添加 1 个</Text>
            {selectedWorkflowId ? (
              <Space wrap size={[6, 6]} className="agent-plugin-selected">
                <Tag closable={!disabled && !workflowMutationPending} onClose={clearWorkflow}>
                  {selectedWorkflow?.name || selectedWorkflowId}
                </Tag>
              </Space>
            ) : null}
          </div>
          <Button
            disabled={disabled || workflowMutationPending}
            icon={<GitBranch size={14} />}
            onClick={() => setWorkflowPickerOpen(true)}
          >
            添加工作流
          </Button>
        </div>
      )}

      {renderVariableRows
        ? renderVariableRows({
            actions: (kind) => renderPluginActions(kind, 'small'),
            selected: (kind) =>
              renderSelected(kind, kind === 'plugin' ? allPluginProjects : skillProjects, {
                emptyLabel: '未选择',
                label: 'id'
              })
          })
        : sources.map((kind) => renderPluginSource(kind))}

      <div className="agent-plugin-row">
        <span className="agent-plugin-row-icon" aria-hidden>
          <Compass size={16} />
        </span>
        <div className="agent-plugin-row-copy">
          <strong>插件组合</strong>
          <Text type="secondary">
            决定智能体发布时使用哪些插件，并查看哪些扩展可在运行时按需接入。
          </Text>
        </div>
        <Button
          ref={marketComposerTrigger}
          disabled={disabled || !currentAgentId}
          icon={<Compass size={14} />}
          onClick={() => setMarketComposerOpen(true)}
        >
          {currentAgentId ? '配置插件' : '先保存智能体'}
        </Button>
      </div>

      {hideWorkflow ? null : (
        <WorkflowPickerDrawer
          open={workflowPickerOpen}
          tenantId={tenantId}
          currentAgentId={currentAgentId}
          selectedWorkflowId={selectedWorkflowId}
          disabled={disabled || workflowMutationPending}
          workflowEditorHref={workflowEditorHref}
          onClose={() => setWorkflowPickerOpen(false)}
          onSelect={selectWorkflow}
        />
      )}

      <Drawer
        open={Boolean(picker)}
        onClose={() => setPicker(undefined)}
        title={
          picker?.kind === 'plugin'
            ? '已安装插件'
            : picker?.source === 'market'
              ? '技能市场'
              : '自建技能'
        }
        size={screens.lg ? '50vw' : '100vw'}
        destroyOnHidden
      >
        {pickerProjects.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={pickerLoading ? '正在加载…' : '暂无可用项'}
          />
        ) : (
          <ul className="agent-plugin-picker-list">
            {pickerProjects.map((project) => {
              const dependencyId = project.dependencyId;
              const selected = selectedInPicker.includes(dependencyId);
              const unavailable = !project.revisionDigest || !project.available;
              return (
                <li key={project.projectId}>
                  <button
                    type="button"
                    className={selected ? 'is-selected' : undefined}
                    aria-pressed={selected}
                    disabled={disabled || unavailable}
                    onClick={() => toggleProject(project)}
                  >
                    <PluginIdentity
                      plugin={{
                        name: project.name,
                        category: picker?.kind === 'skill' ? 'skill' : 'tool'
                      }}
                      summary={project.description || '暂无说明'}
                      badges={
                        selected ? (
                          <PluginStatus tone="selected">已添加</PluginStatus>
                        ) : unavailable ? (
                          <PluginStatus tone="warning">暂不可用</PluginStatus>
                        ) : null
                      }
                      metadata={project.catalogSource === 'platform' ? '平台提供' : undefined}
                    />
                    {selected ? <X size={14} aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Drawer>

      <Drawer
        open={marketComposerOpen}
        onClose={() => setMarketComposerOpen(false)}
        afterOpenChange={(open) => {
          if (!open) marketComposerTrigger.current?.focus();
        }}
        title="配置智能体插件"
        size={screens.lg ? '68vw' : '100vw'}
        destroyOnHidden
      >
        {currentAgentId ? (
          <PluginCompositionSelector
            tenantId={tenantId}
            subject={{ kind: 'agent', id: currentAgentId }}
            disabled={disabled}
          />
        ) : null}
      </Drawer>
    </section>
  );
}
