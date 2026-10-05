import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Form,
  Grid,
  Input,
  Modal,
  Result,
  Tag,
  Typography
} from 'antd';
import { Rocket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentPublishFlowError, type AgentPublishProgress } from '../model/agentPublishFlow';

const { Paragraph, Text } = Typography;
const { TextArea } = Input;

interface PublishAgentFormValues {
  releaseNotes?: string;
}

interface PublishAgentModalProps {
  open: boolean;
  agentName: string;
  memoryEnabled: boolean;
  sandboxEnabled: boolean;
  onClose: () => void;
  onUsePublished?: (releaseId: string) => Promise<void>;
  onPublish: (input: {
    releaseNotes: string;
    onProgress: (progress: AgentPublishProgress) => void;
  }) => Promise<unknown>;
}

export function PublishAgentModal({
  open,
  agentName,
  memoryEnabled,
  sandboxEnabled,
  onClose,
  onPublish,
  onUsePublished
}: PublishAgentModalProps) {
  const screens = Grid.useBreakpoint();
  const [form] = Form.useForm<PublishAgentFormValues>();
  const [progress, setProgress] = useState<AgentPublishProgress>();
  const [error, setError] = useState<string>();
  const [published, setPublished] = useState(false);
  const [releaseId, setReleaseId] = useState<string>();
  const [opening, setOpening] = useState(false);
  const publishing = Boolean(progress) && !published;

  useEffect(() => {
    if (open) return;
    form.resetFields();
    setProgress(undefined);
    setError(undefined);
    setPublished(false);
    setReleaseId(undefined);
  }, [form, open]);

  async function publish() {
    const values = await form.validateFields();
    setError(undefined);
    setProgress({ stage: 'saving', title: '正在保存当前配置' });
    try {
      const release = await onPublish({
        releaseNotes: values.releaseNotes?.trim() ?? '',
        onProgress: setProgress
      });
      if (
        release &&
        typeof release === 'object' &&
        'id' in release &&
        typeof release.id === 'string'
      )
        setReleaseId(release.id);
      setPublished(true);
      setProgress(undefined);
    } catch (publishError) {
      setProgress(undefined);
      setError(presentPublishError(publishError));
    }
  }

  return (
    <Modal
      open={open}
      title="发布智能体"
      width={screens.xl ? '36vw' : screens.lg ? '44vw' : screens.md ? '64vw' : '92vw'}
      closable={!publishing}
      mask={{ closable: !publishing }}
      keyboard={!publishing}
      onCancel={publishing ? undefined : onClose}
      footer={
        published
          ? null
          : [
              <Button key="cancel" disabled={publishing} onClick={onClose}>
                取消
              </Button>,
              <Button
                key="publish"
                type="primary"
                icon={<Rocket size={15} />}
                loading={publishing}
                disabled={publishing}
                onClick={() => void publish()}
              >
                确认发布
              </Button>
            ]
      }
      destroyOnHidden
    >
      {published ? (
        <Result
          status="success"
          title="发布完成"
          subTitle="已创建经过验证的正式版本。成员可见范围仍保持原设置。"
          extra={
            <>
              {onUsePublished && releaseId ? (
                <Button
                  type="primary"
                  loading={opening}
                  aria-label="用于会话"
                  disabled={opening}
                  onClick={async () => {
                    setOpening(true);
                    setError(undefined);
                    try {
                      await onUsePublished(releaseId);
                    } catch {
                      setError('版本已发布，但暂时无法用于会话，请重试。');
                    } finally {
                      setOpening(false);
                    }
                  }}
                >
                  用于会话
                </Button>
              ) : null}
              <Button onClick={onClose}>完成</Button>
              {error ? <Alert type="error" showIcon title={error} /> : null}
            </>
          }
        />
      ) : (
        <Flex vertical gap="middle">
          <div>
            <Text strong>{agentName}</Text>
            <Paragraph type="secondary">
              确认后会先保存当前配置，再由平台完成版本固化和发布检查。成员可见范围不会自动改变。
            </Paragraph>
          </div>

          <Descriptions
            size="small"
            column={1}
            items={[
              {
                key: 'target',
                label: '发布目标',
                children: <Tag color="success">正式版本</Tag>
              },
              {
                key: 'runtime',
                label: '运行插件',
                children: (
                  <Flex gap="small" wrap>
                    <Tag color={memoryEnabled ? 'processing' : 'default'}>
                      {memoryEnabled ? '记忆已配置' : '未配置记忆'}
                    </Tag>
                    <Tag color={sandboxEnabled ? 'processing' : 'default'}>
                      {sandboxEnabled ? '沙箱已开启' : '沙箱未开启'}
                    </Tag>
                  </Flex>
                )
              }
            ]}
          />

          <Form form={form} layout="vertical" requiredMark={false}>
            <Form.Item
              name="releaseNotes"
              label="发布说明（可选）"
              extra="记录本次主要变化，便于后续审计和回滚判断。"
            >
              <TextArea
                autoSize={{ minRows: 3, maxRows: 6 }}
                maxLength={500}
                showCount
                placeholder="例如：优化知识检索与未命中回答"
                disabled={publishing}
              />
            </Form.Item>
          </Form>

          {progress ? <Alert type="info" showIcon title={progress.title} /> : null}
          {error ? <Alert type="error" showIcon title="发布没有完成" description={error} /> : null}
        </Flex>
      )}
    </Modal>
  );
}

function presentPublishError(error: unknown) {
  if (error instanceof AgentPublishFlowError) return error.message;
  return '请稍后重试；当前已发布版本不会受到影响。';
}
