import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { localizedAssetField } from '@keeco/contracts';
import { LocalizedTextInput } from '@keeco/components/advanced/LocalizedTextInput';

import { i18n as assetI18n } from '@keeco/shared/i18n';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import {
  Alert,
  App,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Spin,
  Tag,
  Typography
} from '@keeco/components/basic';
import { GitCommitHorizontal, Rocket } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import {
  useAgentReleases,
  useAgentRevisions,
  useCreateAgentRelease
} from '@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle';
import { formatFullDateTime } from '@keeco/shared/domain';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { type AgentReleaseChannel } from '@keeco/shared/api/types/agentLifecycle';

const { Text } = Typography;
const { TextArea } = Input;

interface ReleaseFormValues {
  revisionId: string;
  channel: AgentReleaseChannel;
  releaseNotes: string;
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
  rolloutConstraints?: string;
}

const RELEASE_CHANNELS: Record<
  AgentReleaseChannel,
  { label: string; description: string; color: string }
> = {
  stable: {
    label: '正式发布',
    description: '面向正式使用者发布，适合已经完整验证的版本。',
    color: 'green'
  },
  beta: {
    label: '测试发布',
    description: '先用于内部或测试场景，确认效果后再正式发布。',
    color: 'blue'
  },
  canary: {
    label: '灰度发布',
    description: '先覆盖少量使用者，观察运行表现后逐步扩大范围。',
    color: 'orange'
  }
};

export function ReleaseDrawer({
  open,
  agentId,
  onClose,
  onPrepareVersion
}: {
  open: boolean;
  agentId: string;
  onClose: () => void;
  onPrepareVersion: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<ReleaseFormValues>();
  const revisions = useAgentRevisions(agentId, { enabled: open });
  const createRelease = useCreateAgentRelease();
  const pageDraft = useManagementFormDraft(open, createRelease.isPending);
  const selectedChannel = Form.useWatch('channel', form) ?? 'stable';
  const sortedRevisions = useMemo(
    () =>
      [...(revisions.data ?? [])].sort(
        (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
      ),
    [revisions.data]
  );
  const revisionOptions = useMemo(
    () =>
      sortedRevisions.map((revision, index) => ({
        value: revision.id,
        label: `${index === 0 ? '最新版本' : `历史版本 ${index + 1}`} · ${formatFullDateTime(
          revision.createdAt
        )} · ${shortIdentifier(revision.id)}`
      })),
    [sortedRevisions]
  );

  useEffect(() => {
    if (!open || revisions.isLoading || revisions.error) return;
    const latestRevision = sortedRevisions[0];
    if (!latestRevision) {
      form.setFieldValue('revisionId', undefined);
      return;
    }
    const selectedRevision = form.getFieldValue('revisionId');
    if (!sortedRevisions.some(({ id }) => id === selectedRevision)) {
      form.setFieldValue('revisionId', latestRevision.id);
    }
  }, [form, open, revisions.error, revisions.isLoading, sortedRevisions]);

  async function publish() {
    try {
      await form.validateFields();
      const values = form.getFieldsValue(true) as ReleaseFormValues;
      await createRelease.mutateAsync({
        agentId,
        body: {
          revisionId: values.revisionId.trim(),
          channel: values.channel,
          releaseNotes: values.releaseNotes,
          i18n: values.i18n,
          rolloutConstraints: (values.rolloutConstraints ?? '')
            .split('\n')
            .map((value) => value.trim())
            .filter(Boolean),
          idempotencyKey: createClientIdempotencyKey('agent-release')
        }
      });
      pageDraft.saved();
      form.resetFields();
      form.setFieldValue('revisionId', sortedRevisions[0]?.id);
      message.success('智能体已发布');
    } catch (error) {
      if (isFormValidationError(error)) return;
      message.error('发布失败，请确认所选版本仍可用后重试');
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      overlaySize="standard"
      title="发布智能体"
      className="agent-workbench-release-drawer"
    >
      <section className="agent-workbench-release-form">
        <Space>
          <Rocket size={18} />
          <Text strong>准备发布</Text>
        </Space>
        {revisions.error ? (
          <Alert
            type="error"
            showIcon
            title="暂时无法加载可发布版本"
            action={
              <Button size="small" onClick={() => void revisions.refetch()}>
                重新加载
              </Button>
            }
          />
        ) : null}
        {!revisions.isLoading && !revisions.error && revisionOptions.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            title="还没有可以发布的版本"
            description="请先完成工作流检查，生成一个可发布版本后再回来。"
            action={
              <Button size="small" type="primary" onClick={onPrepareVersion}>
                生成可发布版本
              </Button>
            }
          />
        ) : null}
        <Form
          form={form}
          layout="vertical"
          onValuesChange={pageDraft.changed}
          initialValues={{ channel: 'stable' }}
          requiredMark={false}
        >
          <Form.Item
            name="revisionId"
            label="发布版本"
            rules={[{ required: true, message: '请选择要发布的版本' }]}
          >
            <Select
              loading={revisions.isLoading}
              options={revisionOptions}
              placeholder={
                revisions.isLoading
                  ? '正在加载可发布版本…'
                  : revisionOptions.length === 0
                    ? '暂无可发布版本'
                    : '选择发布版本'
              }
              disabled={
                revisions.isLoading || Boolean(revisions.error) || revisionOptions.length === 0
              }
              showSearch={{ optionFilterProp: 'label' }}
            />
          </Form.Item>
          <Form.Item label="发布方式">
            <div className="agent-workbench-release-channel">
              <Form.Item name="channel" noStyle>
                <Radio.Group
                  className="tm-option-switch"
                  optionType="button"
                  buttonStyle="solid"
                  options={Object.entries(RELEASE_CHANNELS).map(([value, item]) => ({
                    label: item.label,
                    value
                  }))}
                />
              </Form.Item>
              <Text type="secondary" className="agent-workbench-release-channel-help">
                {RELEASE_CHANNELS[selectedChannel].description}
              </Text>
            </div>
          </Form.Item>
          <Form.Item
            name="releaseNotes"
            label="更新说明"
            rules={[{ required: true, message: '请填写更新说明' }]}
          >
            <LocalizedTextInput field="releaseNotes" label="更新说明" multiline />
          </Form.Item>
          <Disclosure className="agent-workbench-release-advanced">
            <Disclosure.Summary>高级发布设置</Disclosure.Summary>
            <Form.Item
              name="rolloutConstraints"
              label="发布范围规则"
              extra="每行一条规则。留空时按所选发布方式使用默认范围。"
            >
              <TextArea
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="例如：tenant:ring-canary"
              />
            </Form.Item>
          </Disclosure>
          <PrimaryActionButton
            icon={<Rocket size={15} />}
            loading={createRelease.isPending}
            disabled={
              revisions.isLoading || Boolean(revisions.error) || revisionOptions.length === 0
            }
            onClick={() => void publish()}
          >
            确认发布
          </PrimaryActionButton>
        </Form>
      </section>
      {open && <AgentReleaseHistory agentId={agentId} showHeading />}
    </Drawer>
  );
}

export function AgentReleaseHistory({
  agentId,
  showHeading = false
}: {
  agentId: string;
  showHeading?: boolean;
}) {
  const releases = useAgentReleases(agentId);
  const records = (releases.data ?? []).filter((release) => release.audience !== 'personal');
  return (
    <section className="agent-workbench-release-list">
      {showHeading && <Text strong>发布历史</Text>}
      {releases.error ? (
        <Alert
          type="error"
          showIcon
          title="发布记录加载失败"
          action={<Button onClick={() => void releases.refetch()}>重试</Button>}
        />
      ) : releases.isLoading ? (
        <div className="agent-workbench-release-loading" role="status">
          <Spin size="small" />
          <Text type="secondary">正在加载发布历史…</Text>
        </div>
      ) : records.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有发布记录" />
      ) : (
        <div className="agent-workbench-release-items" role="list">
          {records.map((release) => (
            <article key={release.id} className="agent-workbench-release-item" role="listitem">
              <GitCommitHorizontal size={18} />
              <div>
                <Space wrap>
                  <Text strong>
                    {localizedAssetField(release, 'releaseNotes', assetI18n.language) ||
                      '未填写更新说明'}
                  </Text>
                  <Tag color={RELEASE_CHANNELS[release.channel].color}>
                    {RELEASE_CHANNELS[release.channel].label}
                  </Tag>
                </Space>
                <div>
                  <Text type="secondary">
                    发布时间：
                    <time dateTime={release.createdAt}>
                      {formatFullDateTime(release.createdAt)}
                    </time>
                  </Text>
                </div>
                {release.rolloutConstraints.length > 0 ? (
                  <Text type="secondary">发布范围：{release.rolloutConstraints.join('、')}</Text>
                ) : null}
                <Disclosure className="agent-workbench-release-technical">
                  <Disclosure.Summary>查看技术信息</Disclosure.Summary>
                  <Text type="secondary" copyable={{ text: release.id }}>
                    发布编号：{release.id}
                  </Text>
                  <Text type="secondary" copyable={{ text: release.revisionDigest }}>
                    版本摘要：{release.revisionDigest}
                  </Text>
                </Disclosure>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function shortIdentifier(value: string) {
  return value.length > 22 ? `${value.slice(0, 12)}…${value.slice(-6)}` : value;
}

function isFormValidationError(error: unknown): error is { errorFields: unknown[] } {
  return error !== null && typeof error === 'object' && 'errorFields' in error;
}
