import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { App, Button, Form, Input, Modal, Select } from '@keeco/components/basic';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSubmitFeedback } from '@keeco/shared/hooks';

export interface FeedbackCategoryOption {
  label: string;
  value: string;
}

/** Copy for one module's plugin-demand card and its submission modal. */
export interface ModuleFeedbackCard {
  title: string;
  description: string;
  action: string;
  modalTitle: string;
  source: string;
  initialCategory: string;
  categoryLabel: string;
  titlePlaceholder: string;
  descriptionLabel: string;
  descriptionPlaceholder: string;
  detailLabel: string;
  detailPlaceholder: string;
  categories: FeedbackCategoryOption[];
}

interface ModuleDemandForm {
  title: string;
  category: string;
  description: string;
  detail?: string;
  contactEmail?: string;
}

/**
 * The left-rail demand card shared by the core module pages: files a
 * product feedback record so plugin asks land in the same review pipeline
 * regardless of which module surface collected them.
 */
export default function ModuleFeedbackRail({ card }: { card: ModuleFeedbackCard }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const [requestForm] = Form.useForm<ModuleDemandForm>();
  const [requestOpen, setRequestOpen] = useState(false);
  const createModuleRequest = useSubmitFeedback();

  async function submitModuleDemand() {
    try {
      const values = await requestForm.validateFields();
      const category = values.category || card.initialCategory || card.categories[0]?.value;
      const categoryLabel =
        card.categories.find((item) => item.value === category)?.label ?? category;
      const detail = values.detail?.trim();
      await createModuleRequest.mutateAsync({
        title: values.title.trim(),
        description: [
          `${card.categoryLabel}：${categoryLabel}`,
          detail ? `${card.detailLabel}：${detail}` : '',
          '',
          values.description.trim()
        ]
          .filter(Boolean)
          .join('\n'),
        category,
        source: card.source,
        contactEmail: values.contactEmail?.trim() || undefined
      });
      setRequestOpen(false);
      requestForm.resetFields();
      requestForm.setFieldValue('category', card.initialCategory);
      void message.success('需求已提交，平台团队会在后台评审');
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      void message.error('需求提交失败，请稍后重试');
    }
  }

  return (
    <>
      <section className="core-module-feedback-card app-feedback-card">
        <strong>{card.title}</strong>
        <span>{card.description}</span>
        <Button
          className="app-soft-button app-feedback-button"
          icon={<Plus size={15} />}
          onClick={() => setRequestOpen(true)}
        >
          {card.action}
        </Button>
      </section>

      <Modal
        title={card.modalTitle}
        open={requestOpen}
        okText={interfaceCopy('提交')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={createModuleRequest.isPending}
        onCancel={() => {
          if (createModuleRequest.isPending) return;
          setRequestOpen(false);
        }}
        onOk={() => {
          void submitModuleDemand();
        }}
      >
        <Form
          form={requestForm}
          layout="vertical"
          initialValues={{ category: card.initialCategory }}
          requiredMark={false}
        >
          <Form.Item
            name="title"
            label={interfaceCopy('需求名称')}
            rules={[
              { required: true, message: '请输入需求名称' },
              { max: 80, message: '需求名称不能超过 80 个字符' }
            ]}
          >
            <Input placeholder={card.titlePlaceholder} />
          </Form.Item>
          <Form.Item name="category" label={card.categoryLabel} rules={[{ required: true }]}>
            <Select options={card.categories} />
          </Form.Item>
          <Form.Item
            name="description"
            label={card.descriptionLabel}
            rules={[
              { required: true, message: '请说明具体诉求' },
              { min: 12, message: '诉求说明至少 12 个字符' },
              { max: 900, message: '诉求说明不能超过 900 个字符' }
            ]}
          >
            <Input.TextArea
              autoSize={{ minRows: 4, maxRows: 8 }}
              placeholder={card.descriptionPlaceholder}
            />
          </Form.Item>
          <Form.Item
            name="detail"
            label={card.detailLabel}
            rules={[{ max: 300, message: '补充信息不能超过 300 个字符' }]}
          >
            <Input placeholder={card.detailPlaceholder} />
          </Form.Item>
          <Form.Item
            name="contactEmail"
            label={interfaceCopy('联系邮箱')}
            rules={[{ type: 'email', message: '请输入有效邮箱地址' }]}
          >
            <Input placeholder={interfaceCopy('可选，用于后续沟通需求细节')} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
