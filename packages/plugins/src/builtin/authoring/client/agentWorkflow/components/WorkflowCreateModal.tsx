import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { AssetLocalizationFields } from '@keeco/components/advanced/AssetLocalizationFields';
import { localizedAsset, assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { App, Form, Modal, Select } from '@keeco/components/basic';
import type { Workflow } from '@keeco/shared/api/types/workflow';
import { ApiError } from '@keeco/shared/api';
import { useCreateWorkflow } from '@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle';
import { buildWorkflowKey } from '../authoringIdentity';
import { createInitialWorkflowSpec } from '../model/agentDraftFactory';

const WORKFLOW_TAG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/;

interface WorkflowCreateFormValues extends Omit<AssetLocalization, 'name' | 'description'> {
  name: import('@keeco/contracts').AssetText;
  description?: import('@keeco/contracts').AssetText;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [form] = Form.useForm<WorkflowCreateFormValues>();
  const { message } = App.useApp();
  const createWorkflow = useCreateWorkflow();

  function close() {
    if (createWorkflow.isPending) return;
    form.resetFields();
    onCancel();
  }

  async function submit(values: WorkflowCreateFormValues) {
    const localized = assetLocalization(values);
    const localization = {
      ...localized,
      name: localized.name?.trim(),
      description: localized.description?.trim()
    };
    const name = localizedAsset(localization, 'zh-CN').name;
    const description = localizedAsset(localization, 'zh-CN').description;
    const tags = normalizeWorkflowTags(values.tags);

    try {
      const workflow = await createWorkflow.mutateAsync({
        name: localization.name!,
        spec: createInitialWorkflowSpec({
          ...localization,
          key: buildWorkflowKey(name),
          name: localization.name!,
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
      title={interfaceCopy('新建工作流')}
      okText={interfaceCopy('创建并进入编辑器')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={createWorkflow.isPending}
      mask={{ closable: !createWorkflow.isPending }}
      keyboard={!createWorkflow.isPending}
      overlaySize="compact"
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
        <AssetLocalizationFields />
        <Form.Item
          label={interfaceCopy('标签')}
          name="tags"
          extra={interfaceCopy('使用小写字母、数字、短横线或下划线，输入后按回车添加')}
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
            aria-label={interfaceCopy('标签')}
            mode="tags"
            maxCount={12}
            open={false}
            placeholder={interfaceCopy('例如：finance、approval')}
            tokenSeparators={[',', '，']}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
