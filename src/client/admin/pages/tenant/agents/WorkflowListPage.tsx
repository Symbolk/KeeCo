import { App, Button, Modal, Segmented, Space, Tag, Tooltip, Typography } from 'antd';
import type { ProColumns, ProFormInstance } from '@ant-design/pro-components';
import { FileUp, GitBranch, Pencil, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Workflow } from '@tlaic/shared/api';
import { formatFullDateTime } from '@tlaic/shared/domain';
import { useCan, useCurrentUser } from '@tlaic/shared/auth';
import {
  useMembersGovernance,
  useWorkflowAuthorizationMode,
  useWorkflows,
  useUpdateWorkflowAuthorizationMode
} from '@tlaic/shared/hooks';
import type { WorkflowAuthorizationMode } from '@tlaic/shared/api';
import { WorkflowCreateModal } from '@tlaic/shared/authoring/agentWorkflow/components/WorkflowCreateModal';
import { ProPageContainer } from '@tlaic/shared/ui';
import { DataProTable } from '@tlaic/shared/ui';
import { TableActionGroup } from '../../../components/DataTable';
import { workflowEditorPath } from './agentRoutes';
import {
  presentWorkflowActor,
  presentWorkflowAttention,
  presentWorkflowDescription,
  presentWorkflowGraph,
  presentWorkflowReleaseStatus,
  presentWorkflowUsage,
  workflowMatchesKeyword,
  workflowUsersById
} from '@tlaic/shared/authoring/agentWorkflow/model/workflowListPresentation';
import { ExternalWorkflowImportForm } from './workflowImport';
import '@tlaic/shared/authoring/agentWorkflow/agentWorkflowAuthoring.css';
import { useAdminRouteQuery } from '../../../routing';

const { Text } = Typography;

interface WorkflowQueryForm {
  keyword?: string;
}

function isInteractiveTableTarget(event: { target: EventTarget | null }) {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a, .ant-btn, input, textarea, .ant-switch'));
}

export function WorkflowIdentityCell({ workflow }: { workflow: Workflow }) {
  const name = workflow.name.trim() || workflow.id;
  const description = presentWorkflowDescription(workflow.description);

  return (
    <div className="agent-table-name-cell">
      <span className="agent-center-card-mark" aria-hidden>
        <GitBranch size={18} />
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

function WorkflowGraphCell({ workflow }: { workflow: Workflow }) {
  const graph = presentWorkflowGraph(workflow.graph);
  if (graph.nodeCount === 0) {
    return <Text type="secondary">草稿尚未写入节点</Text>;
  }
  return (
    <div className="agent-workflow-graph-cell">
      <strong>{graph.empty ? '尚未编排节点' : `${graph.nodeCount} 个节点`}</strong>
      <div className="agent-workflow-graph-chips">
        {graph.chips.map((chip) => (
          <Tag key={chip.kind}>
            {chip.label}
            {chip.count > 1 ? ` ×${chip.count}` : ''}
          </Tag>
        ))}
      </div>
    </div>
  );
}

export default function WorkflowListPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tid: tenantId } = useAdminRouteQuery();
  const workflowsQuery = useWorkflows();
  const authorizationModeQuery = useWorkflowAuthorizationMode({ staleTime: 10_000 });
  const updateAuthorizationMode = useUpdateWorkflowAuthorizationMode();
  const membersQuery = useMembersGovernance({ staleTime: 60_000 });
  const currentUser = useCurrentUser();
  const canManageAuthorizationMode = useCan('agent.manage');
  const workflows = Array.isArray(workflowsQuery.data) ? workflowsQuery.data : [];
  const usersById = useMemo(
    () => workflowUsersById(membersQuery.data?.members, currentUser),
    [currentUser, membersQuery.data?.members]
  );
  const [importOpen, setImportOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const queryFormRef = useRef<ProFormInstance<WorkflowQueryForm> | undefined>(undefined);

  const filteredWorkflows = useMemo(
    () => workflows.filter((workflow) => workflowMatchesKeyword(workflow, keyword, usersById)),
    [keyword, usersById, workflows]
  );

  async function changeAuthorizationMode(mode: WorkflowAuthorizationMode) {
    if (!canManageAuthorizationMode || mode === authorizationModeQuery.data?.mode) return;
    try {
      await updateAuthorizationMode.mutateAsync(mode);
      void message.success(
        mode === 'enforce' ? '全局授权已切换为强制执行模式' : '全局授权已切换为观察模式'
      );
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '授权模式切换失败');
    }
  }

  const columns: ProColumns<Workflow>[] = useMemo(
    () => [
      {
        title: '搜索',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        fieldProps: {
          allowClear: true,
          placeholder: '搜索名称、发布状态、关注项或节点'
        }
      },
      {
        title: '工作流',
        dataIndex: 'name',
        key: 'name',
        search: false,
        width: 280,
        ellipsis: true,
        render: (_dom, workflow) => <WorkflowIdentityCell workflow={workflow} />
      },
      {
        title: '发布',
        dataIndex: 'releaseStatus',
        key: 'releaseStatus',
        search: false,
        width: 140,
        render: (_dom, workflow) => {
          const status = presentWorkflowReleaseStatus(workflow.releaseStatus);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '关注',
        dataIndex: 'attention',
        key: 'attention',
        search: false,
        width: 120,
        render: (_dom, workflow) => {
          const status = presentWorkflowAttention(workflow);
          return <Tag color={status.color}>{status.label}</Tag>;
        }
      },
      {
        title: '节点',
        key: 'graph',
        search: false,
        width: 280,
        render: (_dom, workflow) => <WorkflowGraphCell workflow={workflow} />
      },
      {
        title: '使用',
        key: 'usage',
        search: false,
        width: 120,
        render: (_dom, workflow) => {
          const usage = presentWorkflowUsage(workflow.usage);
          return (
            <Space size={2} orientation="vertical">
              <Text>{usage.label}</Text>
              {usage.detail ? <Text type="secondary">{usage.detail}</Text> : null}
            </Space>
          );
        }
      },
      {
        title: '版本',
        dataIndex: 'version',
        key: 'version',
        search: false,
        width: 80,
        render: (_dom, workflow) => <Tag variant="filled">v{workflow.version}</Tag>
      },
      {
        title: '更新',
        dataIndex: 'updatedAt',
        key: 'updatedAt',
        search: false,
        width: 168,
        render: (_dom, workflow) => {
          const actor = presentWorkflowActor(workflow.updatedBy, usersById);
          return (
            <Space size={2} orientation="vertical">
              <Text ellipsis={{ tooltip: actor.detail ?? actor.label }}>{actor.label}</Text>
              <Text type="secondary">{formatFullDateTime(workflow.updatedAt)}</Text>
            </Space>
          );
        }
      },
      {
        title: '创建人',
        dataIndex: 'createdBy',
        key: 'createdBy',
        search: false,
        width: 180,
        render: (_dom, workflow) => {
          const actor = presentWorkflowActor(workflow.createdBy, usersById);
          return (
            <Space size={2} orientation="vertical">
              <Text ellipsis={{ tooltip: actor.label }}>{actor.label}</Text>
              {actor.detail ? (
                <Text type="secondary" ellipsis={{ tooltip: actor.detail }}>
                  {actor.detail}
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
        width: 120,
        fixed: 'right',
        disable: true,
        render: (_dom, workflow) => (
          <TableActionGroup
            actions={[
              {
                key: 'edit',
                label: '编辑',
                icon: <Pencil size={14} />,
                onClick: () => navigate(workflowEditorPath(tenantId, workflow.id))
              }
            ]}
            maxVisible={1}
          />
        )
      }
    ],
    [navigate, tenantId, usersById]
  );

  return (
    <ProPageContainer surface="admin" className="agent-governance-page agent-workflow-list-page">
      <WorkflowCreateModal
        open={searchParams.get('create') === 'workflow'}
        onCancel={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('create');
          setSearchParams(next, { replace: true });
        }}
        onCreated={(workflow) =>
          navigate(workflowEditorPath(tenantId, workflow.id), { replace: true })
        }
      />
      <Modal
        open={importOpen}
        title="导入工作流"
        footer={null}
        onCancel={() => setImportOpen(false)}
        destroyOnHidden
        width="72vw"
      >
        <ExternalWorkflowImportForm tenantId={tenantId} />
      </Modal>
      <DataProTable<Workflow, WorkflowQueryForm>
        rowKey="id"
        className="agent-lifecycle-workflow-table"
        formRef={queryFormRef}
        columns={columns}
        dataSource={workflowsQuery.error ? [] : filteredWorkflows}
        loading={workflowsQuery.isLoading}
        listTitle="工作流"
        total={filteredWorkflows.length}
        totalUnit="个"
        columnsStateKey="tenant-workflow-list-v3"
        scroll={{ x: 'max-content' }}
        pagination={{ defaultPageSize: 20 }}
        onSubmit={(values) => setKeyword(values.keyword?.trim() ?? '')}
        onReset={() => {
          queryFormRef.current?.setFieldsValue({ keyword: undefined });
          setKeyword('');
        }}
        loadError={
          workflowsQuery.error
            ? {
                message: '工作流列表加载失败',
                onRetry: () => void workflowsQuery.refetch()
              }
            : null
        }
        options={{ reload: () => void workflowsQuery.refetch() }}
        toolBarRender={() => [
          <Tooltip
            key="workflow-authorization-mode"
            title={
              authorizationModeQuery.data?.mode === 'enforce'
                ? '强制执行：拒绝、待确认或授权服务不可用时，能力节点不会调用 Provider。'
                : '观察模式：记录授权结论，但不会阻止能力节点继续执行。'
            }
          >
            <Space size={8} className="workflow-authorization-mode-control">
              <Text strong>全局授权</Text>
              <Segmented
                value={authorizationModeQuery.data?.mode ?? 'observe'}
                disabled={
                  authorizationModeQuery.isLoading ||
                  updateAuthorizationMode.isPending ||
                  !canManageAuthorizationMode
                }
                options={[
                  { label: '观察', value: 'observe' },
                  { label: '强制执行', value: 'enforce' }
                ]}
                onChange={(value) =>
                  void changeAuthorizationMode(value as WorkflowAuthorizationMode)
                }
              />
            </Space>
          </Tooltip>,
          <Button
            key="import-workflow"
            icon={<FileUp size={15} />}
            onClick={() => setImportOpen(true)}
          >
            导入工作流
          </Button>,
          <Button
            key="create-workflow"
            type="primary"
            icon={<Plus size={15} />}
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.set('create', 'workflow');
              setSearchParams(next);
            }}
          >
            新建工作流
          </Button>
        ]}
        rowClassName="admin-row-clickable"
        onRow={(workflow) => ({
          onClick: (event) => {
            if (isInteractiveTableTarget(event)) return;
            navigate(workflowEditorPath(tenantId, workflow.id));
          }
        })}
        locale={{
          emptyText: (
            <Text type="secondary">
              {keyword.trim()
                ? '没有匹配的工作流，请调整搜索条件'
                : '暂无工作流，可新建或导入后进入画布编排'}
            </Text>
          )
        }}
      />
    </ProPageContainer>
  );
}
