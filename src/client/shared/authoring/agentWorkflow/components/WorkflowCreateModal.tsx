import { App, Form, Input, Modal, Select } from '@keeco/components/basic';
import type { Workflow } from '@keeco/shared/api';
import { ApiError } from '@keeco/shared/api';
import { useCreateWorkflow } from '@keeco/shared/hooks';
import { useResponsiveModalWidth } from '@keeco/components/basic/responsiveOverlay';
import { buildWorkflowKey } from '../authoringIdentity';
import { createInitialWorkflowSpec } from '../model/agentDraftFactory';

const { TextArea } = Input;
const WORKFLOW_TAG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/;

interface WorkflowCreateFormValues {
  name: string;
  description?: string;
  tags?: string[];
}

export interface WorkflowCreateModalProps {
  open: boolean;
  onCancel: () => void;
  onCreated: (workflow: Workflow) => void;
}

function normalizeWorkflowTags(tags: readonly string[] | undefined): string[] {
  return [
    ...new Set((tags ?? []).map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 0))
  ];
}

/** Shared draft-creation dialog used by both management and marketplace workflow lists. */
export function WorkflowCreateModal({ open, onCancel, onCreated }: WorkflowCreateModalProps) {
  const modalWidth = useResponsiveModalWidth('40vw');
  const [form] = Form.useForm<WorkflowCreateFormValues>();
  const { message } = App.useApp();
  const createWorkflow = useCreateWorkflow();

  function close() {
    if (createWorkflow.isPending) return;
    form.resetFields();
    onCancel();
  }

  async function submit(values: WorkflowCreateFormValues) {
    const name = values.name.trim();
    const description = values.description?.trim() ?? '';
    const tags = normalizeWorkflowTags(values.tags);

    try {
      const workflow = await createWorkflow.mutateAsync({
        name,
        spec: createInitialWorkflowSpec({
          key: buildWorkflowKey(name),
          name,
          goal: description,
          tags,
          sandbox: false
        })
      });
      form.resetFields();
      void message.success('工作流已创建');
      onCreated(workflow);
    } catch (error) {
      if (error instanceof ApiError) {
        void message.error(error.message || '工作流创建失败');
        return;
      }
      void message.error((error as Error).message || '工作流创建失败');
    }
  }

  return (
    <Modal
      open={open}
      title="新建工作流"
      okText="创建并进入编辑器"
      cancelText="取消"
      confirmLoading={createWorkflow.isPending}
      mask={{ closable: !createWorkflow.isPending }}
      keyboard={!createWorkflow.isPending}
      width={modalWidth}
      destroyOnHidden
      onCancel={close}
      onOk={() => form.submit()}
      afterOpenChange={(visible) => {
        if (!visible) form.resetFields();
      }}
    >
      <Form<WorkflowCreateFormValues>
        form={form}
        layout="vertical"
        requiredMark={false}
        preserve={false}
        onFinish={(values) => void submit(values)}
      >
        <Form.Item
          label="名称"
          name="name"
          rules={[
            { required: true, whitespace: true, message: '请输入工作流名称' },
            { max: 256, message: '名称不能超过 256 个字符' }
          ]}
        >
          <Input aria-label="名称" autoFocus maxLength={256} placeholder="例如：报销审批流" />
        </Form.Item>
        <Form.Item
          label="描述"
          name="description"
          rules={[{ max: 2000, message: '描述不能超过 2000 个字符' }]}
        >
          <TextArea
            aria-label="描述"
            autoSize={{ minRows: 3, maxRows: 6 }}
            maxLength={2000}
            showCount
            placeholder="说明这个工作流要解决的问题和预期结果"
          />
        </Form.Item>
        <Form.Item
          label="标签"
          name="tags"
          extra="使用小写字母、数字、短横线或下划线，输入后按回车添加"
          rules={[
            {
              validator: async (_, value?: string[]) => {
                const tags = normalizeWorkflowTags(value);
                if (tags.length > 12) throw new Error('最多添加 12 个标签');
                if (tags.some((tag) => !WORKFLOW_TAG_PATTERN.test(tag))) {
                  throw new Error('标签只能使用小写字母、数字、短横线或下划线');
                }
              }
            }
          ]}
        >
          <Select
            aria-label="标签"
            mode="tags"
            maxCount={12}
            open={false}
            placeholder="例如：finance、approval"
            tokenSeparators={[',', '，']}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
