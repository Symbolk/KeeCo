import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { App, Button, Form, Input, Modal, QRCode, Select } from '@keeco/components/basic';
import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSubmitFeedback } from '@keeco/shared/hooks';

type PlatformFeedbackVariant = 'card' | 'host';

interface PlatformFeedbackProps {
  variant?: PlatformFeedbackVariant;
  className?: string;
  /** Controlled modal visibility for `host` / shared entry points. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

interface PlatformFeedbackForm {
  title: string;
  feedbackType: 'experience' | 'bug' | 'workflow' | 'other';
  description: string;
  contactEmail?: string;
}

const trimFeedbackField = (value: string | undefined) => value?.trim();

const platformFeedbackTypeOptions: Array<{
  label: string;
  value: PlatformFeedbackForm['feedbackType'];
}> = [
  {
    get label() {
      return interfaceCopy('平台体验建议');
    },
    value: 'experience'
  },
  {
    get label() {
      return interfaceCopy('功能异常反馈');
    },
    value: 'bug'
  },
  {
    get label() {
      return interfaceCopy('流程效率建议');
    },
    value: 'workflow'
  },
  {
    get label() {
      return interfaceCopy('其他反馈');
    },
    value: 'other'
  }
];

function getPlatformExperienceUrl(pathname: string, search: string) {
  if (typeof window !== 'undefined' && window.location.origin) {
    return `${window.location.origin}${pathname || '/market'}${search}`;
  }
  // No window/origin (SSR or test): return empty rather than a fake
  // "tlaic.local" URL that would render a QR code pointing at a host
  // that does not exist.
  return '';
}

export default function PlatformFeedback({
  variant = 'card',
  className,
  open,
  onOpenChange
}: PlatformFeedbackProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const location = useLocation();
  const { message } = App.useApp();
  const [form] = Form.useForm<PlatformFeedbackForm>();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const createFeedback = useSubmitFeedback();
  const platformExperienceUrl = getPlatformExperienceUrl(location.pathname, location.search);
  const controlled = typeof open === 'boolean';
  const modalOpen = controlled ? open : uncontrolledOpen;

  function setModalOpen(next: boolean) {
    if (!controlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  function openModal() {
    setModalOpen(true);
  }

  function closeModal() {
    if (createFeedback.isPending) return;
    setModalOpen(false);
  }

  async function submitPlatformFeedback() {
    try {
      const values = await form.validateFields();
      const feedbackType =
        platformFeedbackTypeOptions.find((item) => item.value === values.feedbackType)?.label ??
        '平台体验建议';
      await createFeedback.mutateAsync({
        title: values.title.trim(),
        description: [
          `反馈类型：${feedbackType}`,
          `体验入口：${platformExperienceUrl}`,
          '',
          values.description.trim()
        ].join('\n'),
        category: values.feedbackType,
        source: 'app-platform-feedback',
        contactEmail: values.contactEmail?.trim() || undefined
      });
      setModalOpen(false);
      form.resetFields();
      void message.success('平台反馈已提交，感谢你的建议');
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      void message.error('反馈提交失败，请稍后重试');
    }
  }

  const modal = (
    <Modal
      title={interfaceCopy('平台功能反馈')}
      open={modalOpen}
      okText={interfaceCopy('提交')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={createFeedback.isPending}
      onCancel={closeModal}
      onOk={() => {
        void submitPlatformFeedback();
      }}
    >
      <div className="app-platform-qr">
        <QRCode value={platformExperienceUrl} size={132} />
        <span>{interfaceCopy('扫码打开当前平台入口')}</span>
      </div>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ feedbackType: 'experience' }}
        requiredMark={false}
      >
        <Form.Item
          name="title"
          label={interfaceCopy('反馈主题')}
          rules={[
            { required: true, transform: trimFeedbackField, message: '请输入反馈主题' },
            { max: 80, transform: trimFeedbackField, message: '反馈主题不能超过 80 个字符' }
          ]}
        >
          <Input placeholder={interfaceCopy('例如：希望首页支持常用能力置顶')} />
        </Form.Item>
        <Form.Item
          name="feedbackType"
          label={interfaceCopy('反馈类型')}
          rules={[{ required: true }]}
        >
          <Select options={platformFeedbackTypeOptions} />
        </Form.Item>
        <Form.Item
          name="description"
          label={interfaceCopy('反馈说明')}
          rules={[
            { required: true, transform: trimFeedbackField, message: '请说明反馈内容' },
            { min: 8, transform: trimFeedbackField, message: '反馈说明至少 8 个字符' },
            { max: 800, transform: trimFeedbackField, message: '反馈说明不能超过 800 个字符' }
          ]}
        >
          <Input.TextArea
            autoSize={{ minRows: 4, maxRows: 8 }}
            placeholder={interfaceCopy('描述遇到的问题、期望的体验或可改进的流程')}
          />
        </Form.Item>
        <Form.Item
          name="contactEmail"
          label={interfaceCopy('联系邮箱')}
          rules={[{ type: 'email', message: '请输入有效邮箱地址' }]}
        >
          <Input placeholder={interfaceCopy('可选，用于后续沟通反馈细节')} />
        </Form.Item>
      </Form>
    </Modal>
  );

  if (variant === 'host') {
    return modal;
  }

  return (
    <>
      <section className={`app-feedback-card app-platform-feedback-card ${className ?? ''}`}>
        <strong>{interfaceCopy('平台功能反馈')}</strong>
        <Button
          className="app-soft-button app-feedback-button"
          icon={<QrCode size={15} />}
          onClick={openModal}
        >
          {interfaceCopy('提交反馈')}
        </Button>
      </section>
      {modal}
    </>
  );
}
