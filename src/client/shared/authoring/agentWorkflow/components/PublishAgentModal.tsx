import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { LocalizedTextInput } from '@keeco/components/advanced/LocalizedTextInput';
import { PrimaryActionButton } from '@keeco/components/basic';
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Form,
  Modal,
  Result,
  Tag,
  Typography
} from '@keeco/components/basic';
import { Rocket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentPublishFlowError, type AgentPublishProgress } from '../model/agentPublishFlow';

const { Paragraph, Text } = Typography;

interface PublishAgentFormValues {
  releaseNotes?: string;
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
}

interface PublishAgentModalProps {
  open: boolean;
  agentName: string;
  memoryEnabled: boolean;
  sandboxEnabled: boolean;
  onClose: () => void;
  /**
   * T7 用于会话: activates the caller's OWN private use configuration — a
   * separate `audience:'personal'` release plus the installation pin. It is
   * NOT an install of the store release this modal just created.
   */
  onUsePersonal?: () => Promise<void>;
  onPublish: (input: {
    releaseNotes: string;
    i18n?: import('@keeco/contracts').AssetI18n | undefined;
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
  onUsePersonal
}: PublishAgentModalProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [form] = Form.useForm<PublishAgentFormValues>();
  const [progress, setProgress] = useState<AgentPublishProgress>();
  const [error, setError] = useState<string>();
  const [published, setPublished] = useState(false);
  const [opening, setOpening] = useState(false);
  const publishing = Boolean(progress) && !published;

  useEffect(() => {
    if (open) return;
    form.resetFields();
    setProgress(undefined);
    setError(undefined);
    setPublished(false);
  }, [form, open]);

  async function publish() {
    await form.validateFields();
    const values = form.getFieldsValue(true) as PublishAgentFormValues;
    setError(undefined);
    setProgress({ stage: 'saving', title: interfaceCopy('正在保存当前配置') });
    try {
      await onPublish({
        releaseNotes: values.releaseNotes ?? '',
        i18n: values.i18n,
        onProgress: setProgress
      });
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
      title={interfaceCopy('发布智能体')}
      overlaySize="compact"
      closable={!publishing}
      mask={{ closable: !publishing }}
      keyboard={!publishing}
      onCancel={publishing ? undefined : onClose}
      footer={
        published
          ? null
          : [
              <Button key="cancel" disabled={publishing} onClick={onClose}>
                {interfaceCopy('取消')}
              </Button>,
              <PrimaryActionButton
                key="publish"

                icon={<Rocket size={15} />}
                loading={publishing}
                disabled={publishing}
                onClick={() => void publish()}
              >
                {interfaceCopy('确认发布')}
              </PrimaryActionButton>
            ]
      }
      destroyOnHidden
    >
      {published ? (
        <Result
          status="success"
          title={interfaceCopy('发布完成')}
          subTitle="已创建经过验证的正式版本；商店可见范围仍保持原设置。"
          extra={
            <>
              {onUsePersonal ? (
                <PrimaryActionButton
                  loading={opening}
                  aria-label={interfaceCopy('用于会话')}
                  disabled={opening}
                  onClick={async () => {
                    setOpening(true);
                    setError(undefined);
                    try {
                      await onUsePersonal();
                    } catch {
                      setError(
                        '暂时无法设置自己的使用配置，请重试。已发布版本与可见范围不受影响。'
                      );
                    } finally {
                      setOpening(false);
                    }
                  }}
                >
                  {interfaceCopy('用于会话')}
                </PrimaryActionButton>
              ) : null}
              <Button onClick={onClose}>{interfaceCopy('完成')}</Button>
              {error ? <Alert type="error" showIcon title={error} /> : null}
            </>
          }
        />
      ) : (
        <Flex vertical gap="middle">
          <div>
            <Text strong>{agentName}</Text>
            <Paragraph type="secondary">
              {interfaceCopy(
                '确认后会先保存当前配置，再由平台完成版本固化和发布检查。成员可见范围不会自动改变。'
              )}
            </Paragraph>
          </div>

          <Descriptions
            size="small"
            column={1}
            items={[
              {
                key: 'target',
                label: interfaceCopy('发布目标'),
                children: <Tag color="success">{interfaceCopy('正式版本')}</Tag>
              },
              {
                key: 'runtime',
                label: interfaceCopy('运行插件'),
                children: (
                  <Flex gap="small" wrap>
                    <Tag color={memoryEnabled ? 'processing' : 'default'}>
                      {memoryEnabled ? interfaceCopy('记忆已配置') : interfaceCopy('未配置记忆')}
                    </Tag>
                    <Tag color={sandboxEnabled ? 'processing' : 'default'}>
                      {sandboxEnabled ? interfaceCopy('沙箱已开启') : interfaceCopy('沙箱未开启')}
                    </Tag>
                  </Flex>
                )
              }
            ]}
          />

          <Form form={form} layout="vertical" requiredMark={false}>
            <Form.Item
              name="releaseNotes"
              label={interfaceCopy('发布说明（可选）')}
              extra={interfaceCopy('记录本次主要变化，便于后续审计和回滚判断。')}
            >
              <LocalizedTextInput
                field="releaseNotes"
                label={interfaceCopy('版本说明')}
                multiline
              />
            </Form.Item>
          </Form>

          {progress ? <Alert type="info" showIcon title={progress.title} /> : null}
          {error ? (
            <Alert
              type="error"
              showIcon
              title={interfaceCopy('发布没有完成')}
              description={error}
            />
          ) : null}
        </Flex>
      )}
    </Modal>
  );
}

function presentPublishError(error: unknown) {
  if (error instanceof AgentPublishFlowError) return error.message;
  return '请稍后重试；当前已发布版本不会受到影响。';
}
