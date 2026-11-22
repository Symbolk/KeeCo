import { DataProTable, ProPageContainer } from '@keeco/components/advanced';
import type { ProColumns, ProFormInstance } from '@keeco/components/advanced/ProControls';
import {
  App,
  Button,
  Modal,
  Segmented,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import '@keeco/plugins/authoring/client/agentWorkflow/agentWorkflowAuthoring.css';
import { WorkflowCreateModal } from '@keeco/plugins/authoring/client/agentWorkflow/components/WorkflowCreateModal';
import {
  presentWorkflowActor,
  presentWorkflowDescription,
  presentWorkflowDraft,
  presentWorkflowGraphLines,
  presentWorkflowReleaseStatus,
  presentWorkflowUpdatedLine,
  workflowMatchesDirectory,
  workflowUsersById,
  type WorkflowAttentionFilter,
  type WorkflowReleaseFilter
} from '@keeco/plugins/authoring/client/agentWorkflow/model/workflowListPresentation';
import {
  useUpdateWorkflowAuthorizationMode,
  useWorkflowAuthorizationMode,
  useWorkflows
} from '@keeco/plugins/authoring/client/hooks/agentLifecycle';
import { ExternalWorkflowImportForm } from '@keeco/plugins/authoring/client/workflowImport';
import type { Workflow, WorkflowAuthorizationMode } from '@keeco/shared/api/types/workflow';
import { useCan, useCurrentUser } from '@keeco/shared/auth';
import { formatActivityDateTime } from '@keeco/shared/format';
import { useUsers } from '@keeco/shared/hooks';
import { FileUp, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { tenantRoute, useAdminRouteQuery } from '../../../routing';
import { workflowEditorPath } from './agentRoutes';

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
      <div className="agent-table-name-main">
        <strong title={name}>{name}</strong>
        <Text type="secondary" ellipsis={{ tooltip: description }}>
          {description}
        </Text>
      </div>
    </div>
  );
}

export function WorkflowDraftCell({ workflow }: { workflow: Workflow }) {
  const draft = presentWorkflowDraft(workflow);
  return (
    <Space size={2} orientation="vertical">
      {draft.lines.map((line) => (
        <Text key={line}>{line}</Text>
      ))}
    </Space>
  );
}

function WorkflowGraphCell({ workflow }: { workflow: Workflow }) {
  const graph = presentWorkflowGraphLines(workflow.graph);
  return (
    <Space size={2} orientation="vertical">
      {graph.count ? <Text>{graph.count}</Text> : null}
      <Text type="secondary">{graph.detail}</Text>
    </Space>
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
  const canReadMembers = useCan('user.create');
  const membersQuery = useUsers({
    enabled: canReadMembers && Boolean(workflowsQuery.data?.length),
    staleTime: 60_000
  });
  const currentUser = useCurrentUser();
  const canManageAuthorizationMode = useCan('agent.manage');
  const workflows = Array.isArray(workflowsQuery.data) ? workflowsQuery.data : [];
  const usersById = useMemo(
    () => workflowUsersById(canReadMembers ? membersQuery.data : undefined, currentUser),
    [canReadMembers, currentUser, membersQuery.data]
  );
  const [importOpen, setImportOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [releaseFilter, setReleaseFilter] = useState<WorkflowReleaseFilter>('all');
  const [attentionFilter, setAttentionFilter] = useState<WorkflowAttentionFilter>('all');
  const queryFormRef = useRef<ProFormInstance<WorkflowQueryForm> | undefined>(undefined);

  const filteredWorkflows = useMemo(
    () =>
      workflows.filter((workflow) =>
        workflowMatchesDirectory(
          workflow,
          { keyword, release: releaseFilter, attention: attentionFilter },
          usersById
        )
      ),
    [attentionFilter, keyword, releaseFilter, usersById, workflows]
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
          placeholder: '名称、目标或节点'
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
        title: '草稿',
        dataIndex: 'attention',
        key: 'attention',
        search: false,
        width: 150,
        render: (_dom, workflow) => <WorkflowDraftCell workflow={workflow} />
      },
      {
        title: '节点',
        key: 'graph',
        search: false,
        width: 220,
        render: (_dom, workflow) => <WorkflowGraphCell workflow={workflow} />
      },
      {
        title: '最近更新',
        dataIndex: 'updatedAt',
        key: 'updatedAt',
        search: false,
        width: 180,
        render: (_dom, workflow) => {
          const actor = presentWorkflowActor(workflow.updatedBy, usersById);
          const time = formatActivityDateTime(workflow.updatedAt);
          return <Text>{presentWorkflowUpdatedLine(actor.label, time)}</Text>;
        }
      },
      {
        title: '操作',
        key: 'actions',
        valueType: 'option',
        width: 140,
        fixed: 'right',
        disable: true,
        render: (_dom, workflow) => (
          <Space size={4}>
            <Button
              type="text"
              onClick={() => navigate(workflowEditorPath(tenantId, workflow.id, { view: 'debug' }))}
            >
              调试
            </Button>
            <Button
              type="text"
              onClick={() =>
                navigate(workflowEditorPath(tenantId, workflow.id, { view: 'release' }))
              }
            >
              版本
            </Button>
          </Space>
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
        overlaySize="standard"
      >
        <ExternalWorkflowImportForm
          onImported={(id) => navigate(workflowEditorPath(tenantId, id), { replace: true })}
        />
      </Modal>
      <div className="workflow-console-auth-line">
        <Text>
          全局授权 · {authorizationModeQuery.data?.mode === 'enforce' ? '强制执行' : '观察'}
        </Text>
        <Tooltip
          title={
            authorizationModeQuery.data?.mode === 'enforce'
              ? '强制执行：拒绝、待确认或授权服务不可用时，能力节点不会调用 Provider。'
              : '观察模式：记录授权结论，但不会阻止能力节点继续执行。'
          }
        >
          <Segmented
            aria-label="全局授权"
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
            onChange={(value) => void changeAuthorizationMode(value as WorkflowAuthorizationMode)}
          />
        </Tooltip>
        <Link to={tenantRoute(tenantId, 'capability-policies')}>查看授权策略</Link>
      </div>
      <DataProTable<Workflow, WorkflowQueryForm>
        rowKey="id"
        className="agent-lifecycle-workflow-table"
        formRef={queryFormRef}
        columns={columns}
        dataSource={workflowsQuery.error ? [] : filteredWorkflows}
        loading={workflowsQuery.isLoading}
        headerTitle={false}
        columnsStateKey="tenant-workflow-list-v4"
        scroll={{ x: 'max-content' }}
        pagination={{ defaultPageSize: 20 }}
        onSubmit={(values) => setKeyword(values.keyword?.trim() ?? '')}
        onReset={() => {
          queryFormRef.current?.setFieldsValue({ keyword: undefined });
          setKeyword('');
          setReleaseFilter('all');
          setAttentionFilter('all');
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
          <Select<WorkflowReleaseFilter>
            key="release-filter"
            aria-label="全部发布状态"
            value={releaseFilter}
            onChange={setReleaseFilter}
            options={[
              { value: 'all', label: '全部发布状态' },
              { value: 'not_released', label: '未发布' },
              { value: 'stable', label: '正式版已发布' },
              { value: 'beta', label: '测试版已发布' },
              { value: 'canary', label: '灰度版已发布' },
              { value: 'revoked', label: '已撤销' }
            ]}
          />,
          <Select<WorkflowAttentionFilter>
            key="attention-filter"
            aria-label="全部关注项"
            value={attentionFilter}
            onChange={setAttentionFilter}
            options={[
              { value: 'all', label: '全部关注项' },
              { value: 'unchecked', label: '尚未检查' },
              { value: 'issues', label: '待处理' },
              { value: 'ready', label: '检查通过' },
              { value: 'blocked', label: '草稿异常' },
              { value: 'empty', label: '尚未编排' }
            ]}
          />,
          <Button
            key="import-workflow"
            variant="outlined"
            icon={<FileUp size={15} />}
            onClick={() => setImportOpen(true)}
          >
            导入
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
