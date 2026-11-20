import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { App, Button, Drawer, Empty, Space, Tabs, Typography } from '@keeco/components/basic';
import { Copy, GitBranch, Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '@keeco/shared/api';
import { type Workflow } from '@keeco/shared/api/types/workflow';
import {
  useCreateWorkflow,
  useWorkflows
} from '@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle';
import { buildWorkflowKey } from '../authoringIdentity';
import { createInitialWorkflowSpec, createRunnableWorkflowSpec } from '../model/agentDraftFactory';
import {
  STUDIO_PENDING_MODEL_CATALOG_ID,
  STUDIO_PENDING_MODEL_ID
} from '../model/conversationalTemplate';

const { Text } = Typography;

export type WorkflowTemplateKind = 'blank' | 'conversation';

const WORKFLOW_TEMPLATES: Array<{
  id: WorkflowTemplateKind;
  title: string;
  description: string;
}> = [
  {
    id: 'blank',
    get title() {
      return interfaceCopy('空白工作流');
    },
    description: '从空画布开始，自行编排节点与连线'
  },
  {
    id: 'conversation',
    get title() {
      return interfaceCopy('对话流程模板');
    },
    description: '复制 Start → ModelCall → Output → End 模板到工作台'
  }
];

export interface WorkflowPickerDrawerProps {
  open: boolean;
  tenantId: string;
  currentAgentId?: string;
  selectedWorkflowId?: string;
  disabled?: boolean;
  workflowEditorHref?: (workflowId?: string) => string;
  onClose: () => void;
  onSelect: (workflowId: string) => void;
}

function buildTemplateSpec(kind: WorkflowTemplateKind, name: string) {
  const key = buildWorkflowKey(name);
  if (kind === 'conversation') {
    return createRunnableWorkflowSpec({
      key,
      name,
      goal: '描述这个工作流要完成的目标',
      sandbox: false,
      modelId: STUDIO_PENDING_MODEL_ID,
      modelCatalogId: STUDIO_PENDING_MODEL_CATALOG_ID,
      modelRevisionDigest: `sha256:${'a'.repeat(64)}`
    });
  }
  return createInitialWorkflowSpec({
    key,
    name,
    goal: '描述这个工作流要完成的目标',
    sandbox: false
  });
}

function workflowDisplayName(workflow: Workflow) {
  return workflow.name.trim() || workflow.id;
}

function workflowDescription(workflow: Workflow) {
  return workflow.description?.trim() || undefined;
}

export function WorkflowPickerDrawer({
  open,
  selectedWorkflowId,
  disabled,
  workflowEditorHref,
  onClose,
  onSelect
}: WorkflowPickerDrawerProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const navigate = useNavigate();
  const { message } = App.useApp();
  const workflowsQuery = useWorkflows({ enabled: open });
  const createWorkflow = useCreateWorkflow();
  const [tab, setTab] = useState<'owned' | 'market'>('owned');
  const [creatingTemplate, setCreatingTemplate] = useState<WorkflowTemplateKind>();

  const workflows = useMemo(
    () => (Array.isArray(workflowsQuery.data) ? workflowsQuery.data : []),
    [workflowsQuery.data]
  );

  function openWorkspace(workflowId?: string) {
    if (!workflowEditorHref) return;
    onClose();
    navigate(workflowEditorHref(workflowId));
  }

  function selectWorkflow(workflow: Workflow) {
    if (disabled) return;
    onSelect(workflow.id);
    void message.success(`已选用工作流「${workflowDisplayName(workflow)}」`);
    onClose();
  }

  async function copyTemplate(kind: WorkflowTemplateKind) {
    if (disabled || createWorkflow.isPending) return;
    const name = kind === 'blank' ? '未命名工作流' : '对话流程';
    setCreatingTemplate(kind);
    try {
      const workflow = await createWorkflow.mutateAsync({
        name,
        spec: buildTemplateSpec(kind, name)
      });
      void message.success('已从模板创建工作流并绑定');
      onSelect(workflow.id);
      onClose();
      if (workflowEditorHref) navigate(workflowEditorHref(workflow.id));
    } catch (error) {
      if (error instanceof ApiError) {
        void message.error(error.message || '从模板创建失败');
        return;
      }
      void message.error((error as Error).message || '从模板创建失败');
    } finally {
      setCreatingTemplate(undefined);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={interfaceCopy('添加工作流')}
      overlaySize="standard"
      destroyOnHidden
      extra={
        <Button
          color="primary"
          icon={<Plus size={14} />}
          disabled={disabled}
          hidden={!workflowEditorHref}
          onClick={() => openWorkspace()}
        >
          {interfaceCopy('新建工作流')}
        </Button>
      }
    >
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as 'owned' | 'market')}
        items={[
          {
            key: 'owned',
            label: interfaceCopy('已创建'),
            children:
              workflows.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    workflowsQuery.isLoading
                      ? '正在加载…'
                      : '暂无已创建工作流，可新建或从模板市场复制'
                  }
                >
                  <Space wrap>
                    <Button
                      color="primary"
                      icon={<Plus size={14} />}
                      disabled={disabled}
                      hidden={!workflowEditorHref}
                      onClick={() => openWorkspace()}
                    >
                      {interfaceCopy('新建工作流')}
                    </Button>
                    <Button disabled={disabled} onClick={() => setTab('market')}>
                      {interfaceCopy('模板市场')}
                    </Button>
                  </Space>
                </Empty>
              ) : (
                <ul className="agent-workflow-picker-list">
                  {workflows.map((workflow) => {
                    const selected = selectedWorkflowId === workflow.id;
                    const title = workflowDisplayName(workflow);
                    const description = workflowDescription(workflow);
                    return (
                      <li key={workflow.id}>
                        <div
                          className={
                            selected
                              ? 'agent-workflow-picker-row is-selected'
                              : 'agent-workflow-picker-row'
                          }
                        >
                          <ControlButton
                            htmlType="button"
                            className="agent-workflow-picker-select"
                            disabled={disabled}
                            title={description ? `${title} — ${description}` : title}
                            onClick={() => selectWorkflow(workflow)}
                          >
                            <span className="agent-workflow-picker-copy">
                              <strong>{title}</strong>
                              {description ? (
                                <Text type="secondary" className="agent-workflow-picker-desc">
                                  {description}
                                </Text>
                              ) : null}
                            </span>
                            <span
                              className={
                                selected
                                  ? 'agent-workflow-picker-action is-selected'
                                  : 'agent-workflow-picker-action'
                              }
                            >
                              <GitBranch size={14} aria-hidden />
                              {selected ? interfaceCopy('已选用') : interfaceCopy('选用')}
                            </span>
                          </ControlButton>
                          <Button
                            type="text"
                            size="small"
                            icon={<Pencil size={14} />}
                            disabled={disabled || !workflowEditorHref}
                            onClick={() => openWorkspace(workflow.id)}
                          >
                            {interfaceCopy('编辑')}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )
          },
          {
            key: 'market',
            label: interfaceCopy('模板市场'),
            children: (
              <ul className="agent-workflow-picker-list agent-workflow-template-list">
                {WORKFLOW_TEMPLATES.map((template) => (
                  <li key={template.id}>
                    <div className="agent-workflow-picker-row">
                      <ControlButton
                        htmlType="button"
                        className="agent-workflow-picker-select"
                        disabled={disabled || createWorkflow.isPending}
                        onClick={() => void copyTemplate(template.id)}
                      >
                        <span className="agent-workflow-picker-copy">
                          <strong>{template.title}</strong>
                          <Text type="secondary" className="agent-workflow-picker-desc">
                            {template.description}
                          </Text>
                        </span>
                        <span className="agent-workflow-picker-action">
                          <Copy size={14} aria-hidden />
                          {creatingTemplate === template.id
                            ? interfaceCopy('创建中…')
                            : interfaceCopy('复制并选用')}
                        </span>
                      </ControlButton>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        ]}
      />
    </Drawer>
  );
}
