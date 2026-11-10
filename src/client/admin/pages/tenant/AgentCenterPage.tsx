import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  Button,
  Drawer,
  Input,
  Modal,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { type ProColumns } from '@keeco/components/advanced/ProControls';
import { Code2, GitBranch, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Agent } from '@keeco/shared/api';
import { useAgents, useAgentReleaseCatalog, useTenantAgentGrants } from '@keeco/shared/hooks';
import { DataProTable, ProPageContainer } from '@keeco/components/advanced';
import { TableActionGroup, type TableActionItem } from '@keeco/components';
import { agentImportStudioPath, agentStudioPath } from './agents/agentRoutes';
import { SandboxManifestGrantsTab } from './agents/components/SandboxManifestGrantsTab';
import { AgentReleaseHistory } from './agents/components/ReleaseDrawer';
import { AgentGrantCreatePanel } from './agents/components/AgentGrantCreatePanel';
import {
  agentMatchesKeyword,
  findAgentGrant,
  presentAgentAuthorization,
  presentAgentEnvironmentStatus,
  presentAgentInspectionStatus,
  presentAgentReleaseStatus,
  presentAgentSourceKind
} from '@keeco/shared/authoring/agentWorkflow/model/agentCatalogPresentation';
import {
  importStudioForAgent,
  isPlatformNativeAgent
} from '@keeco/shared/authoring/agentWorkflow/model/agentStudioAccess';
import './AgentGovernancePages.css';
import { tenantRoute, useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

interface AgentQueryForm {
  keyword?: string;
}

export function agentCreatePath(tenantId: string, task: 'new' | 'import' = 'new') {
  if (task === 'import') {
    return tenantRoute(tenantId, 'agent', { task });
  }
  return agentStudioPath(tenantId);
}

export function canPublishAgentFromLibrary(agent: Agent) {
  return isPlatformNativeAgent(agent.sourceKind);
}

export function canEditAgentFromLibrary(agent: Agent) {
  return isPlatformNativeAgent(agent.sourceKind) || Boolean(importStudioForAgent(agent.sourceKind));
}

type AgentAccessKind = 'native' | 'git';

const AGENT_ACCESS_METHODS = [
  {
    kind: 'native',
    title: '从空白开始',
    description: '配置目标、模型和可用工具',
    icon: Code2
  },
  {
    kind: 'git',
    title: 'Git 仓库',
    description: '从 GitHub、GitLab 或自建仓库导入',
    icon: GitBranch
  }
] as const;

export function agentEditPath(tenantId: string, agentId: string, sourceKind: Agent['sourceKind']) {
  const importStudio = importStudioForAgent(sourceKind);
  if (importStudio) {
    return agentImportStudioPath(tenantId, importStudio, { agentId });
  }
  return agentStudioPath(tenantId, agentId);
}

export function AgentIdentityCell({ agent }: { agent: Agent }) {
  const name = assetDisplayView(agent).name.trim() || agent.id;
  const description = assetDisplayView(agent).description?.trim();

  return (
    <div className="agent-table-name-cell">
      <div className="agent-table-name-main">
        <strong title={name}>{name}</strong>
        <Text type="secondary">
          {presentAgentSourceKind(agent.sourceKind)} · v{agent.version}
        </Text>
        {description && (
          <Text type="secondary" ellipsis={{ tooltip: description }}>
            {description}
          </Text>
        )}
      </div>
    </div>
  );
}

export default function AgentCenterPage() {
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();

  const agentsQuery = useAgents();
  const grantsQuery = useTenantAgentGrants();
  const releases = useAgentReleaseCatalog();
  const latestReleases = useMemo(() => {
    const latest = new Map<string, NonNullable<typeof releases.data>[number]>();
    for (const release of releases.data ?? []) {
      const previous = latest.get(release.agentId);
      if (
        release.status === 'published' &&
        (!previous || release.publishedAt > previous.publishedAt)
      )
        latest.set(release.agentId, release);
    }
    return latest;
  }, [releases.data]);
  const [createOpen, setCreateOpen] = useState(false);
  const [historyAgent, setHistoryAgent] = useState<Agent>();
  const [grantAgentId, setGrantAgentId] = useState<string>();
  const [keyword, setKeyword] = useState('');

  const agents = agentsQuery.error ? [] : (agentsQuery.data ?? []);
  const filteredAgents = useMemo(
    () => agents.filter((agent) => agentMatchesKeyword(agent, keyword)),
    [agents, keyword]
  );
  const grantAgent = agents.find((agent) => agent.id === grantAgentId);
  const selectedGrant = grantAgentId ? findAgentGrant(grantAgentId, grantsQuery.data) : undefined;

  function chooseAccessMethod(kind: AgentAccessKind) {
    setCreateOpen(false);
    if (kind === 'native') {
      navigate(agentStudioPath(tenantId));
      return;
    }
    navigate(agentImportStudioPath(tenantId, kind));
  }

  function openEdit(agent: Agent) {
    if (!canEditAgentFromLibrary(agent)) return;
    navigate(agentEditPath(tenantId, agent.id, agent.sourceKind));
  }

  function openPublish(agent: Agent) {
    if (!canPublishAgentFromLibrary(agent)) return;
    navigate(agentStudioPath(tenantId, agent.id, { publish: true }));
  }

  const columns: ProColumns<Agent>[] = useMemo(
    () => [
      {
        title: '智能体',
        dataIndex: 'name',
        key: 'name',
        search: false,
        render: (_dom, agent) => <AgentIdentityCell agent={agent} />
      },
      {
        title: '运行准备',
        key: 'readiness',
        search: false,
        render: (_dom, agent) => {
          const inspection = presentAgentInspectionStatus(agent.inspectionStatus);
          const environment = presentAgentEnvironmentStatus(agent.environmentStatus);
          return (
            <div className="agent-readiness">
              <span>检查 · {inspection.label}</span>
              <span>环境 · {environment.label}</span>
            </div>
          );
        }
      },
      {
        title: '发布',
        dataIndex: 'releaseStatus',
        key: 'releaseStatus',
        search: false,
        width: 140,
        render: (_dom, agent) => {
          if (releases.isLoading || releases.error)
            return <Text type="secondary">{releases.error ? '读取失败' : '加载中…'}</Text>;
          const current = latestReleases.get(agent.id);
          if (!current) return <Text type="secondary">暂无可用发布</Text>;
          const status = presentAgentReleaseStatus(current.channel);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '授权',
        key: 'authorization',
        search: false,
        width: 140,
        render: (_dom, agent) => {
          if (grantsQuery.error || grantsQuery.isLoading)
            return <Text type="secondary">{grantsQuery.error ? '读取失败' : '加载中…'}</Text>;
          const auth = presentAgentAuthorization(agent.id, grantsQuery.data);
          return (
            <Space size={4} orientation="vertical">
              <Tag color={auth.color}>{auth.label}</Tag>
              {auth.detail ? (
                <Text type="secondary" ellipsis={{ tooltip: auth.detail }}>
                  {auth.detail}
                </Text>
              ) : null}
            </Space>
          );
        }
      },
      {
        title: '操作',
        key: 'actions',
        valueType: 'option',
        width: 280,
        fixed: 'right',
        disable: true,
        render: (_dom, agent) => {
          const actions: TableActionItem[] = [];
          if (canEditAgentFromLibrary(agent)) {
            actions.push({
              key: 'edit',
              label: '编辑',
              onClick: () => openEdit(agent)
            });
          }
          if (
            findAgentGrant(agent.id, grantsQuery.data) ||
            isPlatformNativeAgent(agent.sourceKind)
          ) {
            actions.push({
              key: 'grant',
              label: '授权',
              onClick: () => setGrantAgentId(agent.id)
            });
          }
          actions.push({
            key: 'requests',
            label: '模型请求',
            onClick: () => navigate(tenantRoute(tenantId, 'traces', { agentId: agent.id }))
          });
          if (canPublishAgentFromLibrary(agent)) {
            actions.push(
              {
                key: 'publish',
                label: '发布',
                onClick: () => openPublish(agent)
              },
              { key: 'history', label: '发布历史', onClick: () => setHistoryAgent(agent) }
            );
          }
          return (
            <TableActionGroup
              className="agent-directory-actions"
              actions={actions}
              maxVisible={3}
            />
          );
        }
      }
    ],
    [
      grantsQuery.data,
      grantsQuery.error,
      grantsQuery.isLoading,
      releases.isLoading,
      releases.error,
      latestReleases,
      navigate,
      tenantId
    ]
  );

  return (
    <ProPageContainer surface="admin" className="agent-governance-page">
      {grantsQuery.error && (
        <Alert
          type="warning"
          title="智能体授权记录读取失败"
          action={<Button onClick={() => void grantsQuery.refetch()}>重试</Button>}
        />
      )}
      <header className="agent-directory-toolbar">
        <h2>
          智能体{' '}
          <Text type="secondary">
            {agentsQuery.isLoading || agentsQuery.error ? '' : filteredAgents.length}
          </Text>
        </h2>
        <div>
          <Input
            aria-label="搜索智能体"
            placeholder="名称、简介或来源"
            value={keyword}
            allowClear
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Button onClick={() => void Promise.all([agentsQuery.refetch(), grantsQuery.refetch()])}>
            刷新
          </Button>
          <Button type="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
            新建智能体
          </Button>
        </div>
      </header>
      <DataProTable<Agent, AgentQueryForm>
        rowKey="id"
        className="agent-lifecycle-agent-table"
        search={false}
        cardBordered={false}
        columns={columns}
        dataSource={filteredAgents}
        loading={agentsQuery.isLoading}
        columnsStateKey="tenant-agent-center-v2"
        scroll={{ x: 'max-content' }}
        pagination={{ defaultPageSize: 20 }}

        loadError={
          agentsQuery.error
            ? {
                message: '智能体列表加载失败',
                onRetry: () => void agentsQuery.refetch()
              }
            : null
        }
        options={false}
        toolBarRender={false}
        locale={{
          emptyText: (
            <Text type="secondary">
              {keyword.trim() ? '没有匹配的智能体，请调整搜索条件' : '暂无智能体'}
            </Text>
          )
        }}
      />

      <Drawer
        open={Boolean(historyAgent)}
        title={`${historyAgent?.name || '智能体'} · 发布历史`}
        overlaySize="standard"
        onClose={() => setHistoryAgent(undefined)}
        destroyOnHidden
      >
        {historyAgent && <AgentReleaseHistory agentId={historyAgent.id} />}
      </Drawer>

      <Drawer
        open={Boolean(grantAgentId)}
        title={`${grantAgent?.name || '智能体'} · 授权与升级`}
        overlaySize="standard"
        destroyOnHidden
        onClose={() => setGrantAgentId(undefined)}
      >
        {selectedGrant ? (
          <SandboxManifestGrantsTab
            grantEntry={selectedGrant}
            packageKey={selectedGrant?.release.key}
            disabled={grantsQuery.isLoading}
          />
        ) : grantAgent && !grantsQuery.isLoading && !grantsQuery.error ? (
          <AgentGrantCreatePanel key={grantAgent.id} agent={grantAgent} />
        ) : (
          <Text type="secondary">
            {grantsQuery.error ? '授权记录加载失败，请刷新后重试' : '正在加载授权记录…'}
          </Text>
        )}
      </Drawer>

      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        title="新建智能体"
        overlaySize="compact"
        centered
        destroyOnHidden
      >
        <div className="agent-access-grid">
          {AGENT_ACCESS_METHODS.map(({ kind, title, description, icon: Icon }) => (
            <ControlButton
              key={kind}
              htmlType="button"
              className="agent-access-card"
              onClick={() => chooseAccessMethod(kind)}
            >
              <span className="agent-access-card-icon" aria-hidden>
                <Icon size={22} />
              </span>
              <span className="agent-access-card-main">
                <strong>{title}</strong>
                <Text type="secondary">{description}</Text>
              </span>
            </ControlButton>
          ))}
        </div>
      </Modal>
    </ProPageContainer>
  );
}
