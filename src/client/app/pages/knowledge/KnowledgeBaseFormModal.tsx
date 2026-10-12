import { Form, Input, Modal, Switch } from '@keeco/components/basic';
import { useEffect } from 'react';
import type { KnowledgeBase } from '@keeco/shared/api';

export interface KnowledgeBaseFormValues {
  name: string;
  description: string;
  enabled: boolean;
}

export function KnowledgeBaseFormModal({
  open,
  editing,
  submitting,
  onClose,
  onSubmit
}: {
  open: boolean;
  editing: KnowledgeBase | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: KnowledgeBaseFormValues) => void;
}) {
  const [form] = Form.useForm<KnowledgeBaseFormValues>();

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      name: editing?.name ?? '',
      description: editing?.description ?? '',
      enabled: editing?.enabled ?? true
    });
  }, [editing, form, open]);

  return (
    <Modal
      title={editing ? '编辑知识库' : '新建知识库'}
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={submitting}
      okText="保存"
      cancelText="取消"
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(values) => onSubmit(values)}>
        <Form.Item
          name="name"
          label="名称"
          rules={[
            { required: true, whitespace: true, message: '请输入知识库名称' },
            { max: 80, message: '名称不超过 80 个字符' }
          ]}
        >
          <Input placeholder="例如：产品使用手册" maxLength={80} />
        </Form.Item>
        <Form.Item
          name="description"
          label="描述"
          rules={[{ max: 300, message: '描述不超过 300 个字符' }]}
        >
          <Input.TextArea
            placeholder="这个知识库存放什么内容、给谁使用"
            rows={3}
            maxLength={300}
            showCount
          />
        </Form.Item>
        {editing ? (
          <Form.Item name="enabled" label="状态" valuePropName="checked">
            <Switch checkedChildren="启用" unCheckedChildren="停用" />
          </Form.Item>
        ) : null}
      </Form>
    </Modal>
  );
}
