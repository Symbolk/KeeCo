import { App, Button, Drawer, Grid, Modal, Space, Tag, Typography } from 'antd';
import { type ProColumns, type ProFormInstance } from '@ant-design/pro-components';
import {
  ArrowRight,
  Bot,
  Boxes,
  Code2,
  GitBranch,
  Layers3,
  Pencil,
  Plus,
  Rocket
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Agent } from '@tlaic/shared/api';
import { useAgents, useTenantAgentGrants } from '@tlaic/shared/hooks';
import { ProPageContainer } from '@tlaic/shared/ui';
import { DataProTable } from '@tlaic/shared/ui';
import { TableActionGroup, type TableActionItem } from '../../components/DataTable';
import { agentImportStudioPath, agentStudioPath } from './agents/agentRoutes';
import { SandboxManifestGrantsTab } from './agents/components/SandboxManifestGrantsTab';
import { AgentGrantCreatePanel } from './agents/components/AgentGrantCreatePanel';
import {
  agentMatchesKeyword,
  findAgentGrant,
  presentAgentAuthorization,
  presentAgentEnvironmentStatus,
  presentAgentInspectionStatus,
  presentAgentReleaseStatus,
  presentAgentSourceKind
} from '@tlaic/shared/authoring/agentWorkflow/model/agentCatalogPresentation';
import {
  importStudioForAgent,
  isPlatformNativeAgent
} from '@tlaic/shared/authoring/agentWorkflow/model/agentStudioAccess';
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

type AgentAccessKind = 'native' | 'git' | 'oci' | 'source';

const AGENT_ACCESS_METHODS = [
  {
    kind: 'oci',
    title: 'OCI 镜像',
    description: '从容器镜像仓库导入',
    support: '支持 Docker / OCI 标准',
    icon: Boxes
  },
  {
    kind: 'git',
    title: 'Git 仓库',
    description: '从 Git 仓库导入',
    support: '支持 GitHub / GitLab / 自建',
    icon: GitBranch
  },
  {
    kind: 'source',
    title: '源代码',
    description: '上传源代码包导入',
    support: '支持 .zip / .tar.gz',
    icon: Layers3
  },
  {
    kind: 'native',
    title: '平台原生',
    description: '在 Studio 中从空配置开始',
    support: '无需外部资源',
    icon: Code2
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
  const name = agent.name.trim() || agent.id;
  const description = agent.description?.trim() || '暂无简介';

  return (
    <div className="agent-table-name-cell">
      <span className="agent-center-card-mark" aria-hidden>
        <Bot size={18} />
      </span>
      <div className="agent-table-name-main">
        <strong title={name}>{name}</strong>
        <Text type="secondary" ellipsis={{ tooltip: description }}>
          {description}
        </Text>
      </div>
    </div>
  );
}

export default function AgentCenterPage() {
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();
  const { message } = App.useApp();
  const agentsQuery = useAgents();
  const grantsQuery = useTenantAgentGrants();
  const [createOpen, setCreateOpen] = useState(false);
  const [grantAgentId, setGrantAgentId] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const queryFormRef = useRef<ProFormInstance<AgentQueryForm> | undefined>(undefined);
  const screens = Grid.useBreakpoint();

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
    void message.info('打开发布流程');
    navigate(agentStudioPath(tenantId, agent.id, { publish: true }));
  }

  const columns: ProColumns<Agent>[] = useMemo(
    () => [
      {
        title: '搜索',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        fieldProps: {
          allowClear: true,
          placeholder: '搜索名称、简介或来源'
        }
      },
      {
        title: '智能体',
        dataIndex: 'name',
        key: 'name',
        search: false,
        render: (_dom, agent) => <AgentIdentityCell agent={agent} />
      },
      {
        title: '来源',
        dataIndex: 'sourceKind',
        key: 'sourceKind',
        search: false,
        width: 120,
        render: (_dom, agent) => <Tag>{presentAgentSourceKind(agent.sourceKind)}</Tag>
      },
      {
        title: '检查',
        dataIndex: 'inspectionStatus',
        key: 'inspectionStatus',
        search: false,
        width: 120,
        render: (_dom, agent) => {
          const status = presentAgentInspectionStatus(agent.inspectionStatus);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '环境',
        dataIndex: 'environmentStatus',
        key: 'environmentStatus',
        search: false,
        width: 120,
        render: (_dom, agent) => {
          const status = presentAgentEnvironmentStatus(agent.environmentStatus);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '发布',
        dataIndex: 'releaseStatus',
        key: 'releaseStatus',
        search: false,
        width: 140,
        render: (_dom, agent) => {
          const status = presentAgentReleaseStatus(agent.releaseStatus);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '授权',
        key: 'authorization',
        search: false,
        width: 140,
        render: (_dom, agent) => {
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
        title: '版本',
        dataIndex: 'version',
        key: 'version',
        search: false,
        width: 88,
        render: (_dom, agent) => <Tag variant="filled">v{agent.version}</Tag>
      },
      {
        title: '操作',
        key: 'actions',
        valueType: 'option',
        width: 180,
        fixed: 'right',
        disable: true,
        render: (_dom, agent) => {
          const actions: TableActionItem[] = [];
          if (canEditAgentFromLibrary(agent)) {
            actions.push({
              key: 'edit',
              label: '编辑',
              icon: <Pencil size={14} />,
              onClick: () => openEdit(agent)
            });
          }
          if (canPublishAgentFromLibrary(agent)) {
            actions.push({
              key: 'publish',
              label: '发布',
              icon: <Rocket size={14} />,
              primary: true,
              onClick: () => openPublish(agent)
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
          if (actions.length === 0) return null;
          return <TableActionGroup actions={actions} maxVisible={3} />;
        }
      }
    ],
    [grantsQuery.data, navigate, tenantId]
  );

  return (
    <ProPageContainer surface="admin" className="agent-governance-page">
      <DataProTable<Agent, AgentQueryForm>
        rowKey="id"
        className="agent-lifecycle-agent-table"
        formRef={queryFormRef}
        columns={columns}
        dataSource={filteredAgents}
        loading={agentsQuery.isLoading}
        listTitle="智能体"
        total={filteredAgents.length}
        totalUnit="个"
        columnsStateKey="tenant-agent-center-v2"
        scroll={{ x: 'max-content' }}
        pagination={{ defaultPageSize: 20 }}
        onSubmit={(values) => setKeyword(values.keyword?.trim() ?? '')}
        onReset={() => {
          queryFormRef.current?.setFieldsValue({ keyword: undefined });
          setKeyword('');
        }}
        loadError={
          agentsQuery.error
            ? {
                message: '智能体列表加载失败',
                onRetry: () => void agentsQuery.refetch()
              }
            : null
        }
        options={{ reload: () => void agentsQuery.refetch() }}
        toolBarRender={() => [
          <Button
            key="create-agent"
            type="primary"
            icon={<Plus size={15} />}
            onClick={() => setCreateOpen(true)}
          >
            新建智能体
          </Button>
        ]}
        locale={{
          emptyText: (
            <Text type="secondary">
              {keyword.trim() ? '没有匹配的智能体，请调整搜索条件' : '暂无智能体，点击右上角新建'}
            </Text>
          )
        }}
      />

      <Drawer
        open={Boolean(grantAgentId)}
        title={`${grantAgent?.name || '智能体'} · 授权与升级`}
        size={screens.lg ? '48vw' : screens.md ? '68vw' : '100vw'}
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
        width={screens.lg ? '64vw' : '92vw'}
        centered
        destroyOnHidden
      >
        <div className="agent-access-heading">
          <Typography.Title level={4}>新建智能体</Typography.Title>
        </div>
        <div className="agent-access-grid">
          {AGENT_ACCESS_METHODS.map(({ kind, title, description, support, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              className="agent-access-card"
              onClick={() => chooseAccessMethod(kind)}
            >
              <span className="agent-access-card-icon" aria-hidden>
                <Icon size={26} />
              </span>
              <span className="agent-access-card-main">
                <strong>{title}</strong>
                <Text type="secondary">{description}</Text>
                <span className="agent-access-card-footer">
                  <Text type="secondary">{support}</Text>
                  <ArrowRight size={16} aria-hidden />
                </span>
              </span>
            </button>
          ))}
        </div>
      </Modal>
    </ProPageContainer>
  );
}
