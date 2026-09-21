import {
  Alert,
  App,
  Button,
  Drawer,
  Empty,
  Form,
  Grid,
  Input,
  Popconfirm,
  Radio,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd';
import { Rocket, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  workflowApi,
  type WorkflowProductionRelease,
  type WorkflowProductionRuntimeRevision,
  type WorkflowReleaseChannel
} from '@tlaic/shared/api';
import { formatFullDateTime } from '@tlaic/shared/domain';

const { Text } = Typography;
const { TextArea } = Input;

interface WorkflowReleaseFormValues {
  channel: WorkflowReleaseChannel;
  releaseNotes: string;
  rolloutConstraints?: string;
  environmentId: string;
}

const CHANNEL_LABELS: Record<WorkflowReleaseChannel, string> = {
  stable: '正式发布',
  beta: '测试发布',
  canary: '灰度发布'
};

export function WorkflowReleaseDrawer({
  open,
  workflowId,
  onClose
}: {
  open: boolean;
  workflowId: string;
  onClose: () => void;
}) {
  const screens = Grid.useBreakpoint();
  const { message } = App.useApp();
  const [form] = Form.useForm<WorkflowReleaseFormValues>();
  const [releases, setReleases] = useState<WorkflowProductionRelease[]>([]);
  const [publishError, setPublishError] = useState<string>();
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [revokingId, setRevokingId] = useState<string>();
  const [progress, setProgress] = useState<string>();
  const [runtime, setRuntime] = useState<WorkflowProductionRuntimeRevision>();
  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      channel: form.getFieldValue('channel') ?? 'stable',
      environmentId: form.getFieldValue('environmentId') || 'production'
    });
    void loadReleases();
  }, [form, open, workflowId]);

  async function loadReleases() {
    setLoadingHistory(true);
    try {
      setReleases(await workflowApi.listProductionReleases(workflowId));
    } catch {
      message.error('发布记录加载失败，请稍后重试');
    } finally {
      setLoadingHistory(false);
    }
  }

  async function publish() {
    try {
      const values = await form.validateFields();
      setPublishError(undefined);
      setPublishing(true);
      setRuntime(undefined);
      setProgress('正在保存当前工作流');
      const candidate = await workflowApi.createProductionCandidate(workflowId);
      setProgress('正在检查工作流');
      const evidence = await workflowApi.validateProductionCandidate(
        workflowId,
        candidate.candidate.id
      );
      const failed = evidence.find(({ result }) => result !== 'passed');
      if (failed) {
        throw new Error(
          failed.findings[0]?.message || failed.reasonCodes[0] || `生产校验未通过：${failed.suite}`
        );
      }
      setProgress('正在准备发布');
      const admission = await workflowApi.admitProductionCandidate(
        workflowId,
        candidate.candidate.id
      );
      if (admission.decision.outcome !== 'approved' || !admission.revision) {
        throw new Error(admission.decision.reasonCodes[0] || '生产准入未通过');
      }
      setProgress('正在发布');
      const publication = await workflowApi.createProductionRelease(workflowId, {
        revisionId: admission.revision.id,
        channel: values.channel,
        releaseNotes: (values.releaseNotes ?? '').trim(),
        rolloutConstraints: (values.rolloutConstraints ?? '')
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean),
        environmentId: values.environmentId.trim(),
        executionMode: 'auto'
      });
      setRuntime(publication.runtimeRevision);
      setProgress(undefined);
      form.setFieldValue('releaseNotes', '');
      form.setFieldValue('rolloutConstraints', '');
      await loadReleases();
      message.success('工作流已发布，可开始使用');
    } catch (error) {
      if (isFormValidationError(error)) return;
      setProgress(undefined);
      setPublishError((error as Error).message || '工作流发布失败');
    } finally {
      setPublishing(false);
    }
  }

  async function revoke(release: WorkflowProductionRelease) {
    setRevokingId(release.id);
    try {
      await workflowApi.revokeProductionRelease(workflowId, release.id, 'operator_rollback');
      message.success('该工作流发布已撤销，后续运行将不再接纳');
      await loadReleases();
    } catch (error) {
      message.error((error as Error).message || '撤销失败，请确认发布仍处于生效状态');
    } finally {
      setRevokingId(undefined);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size={screens.lg ? '48vw' : screens.md ? '68vw' : '100vw'}
      title="发布工作流"
      className="agent-workbench-release-drawer"
    >
      <Alert
        type="info"
        showIcon
        title="发布当前内容"
        description="发布前会检查工作流是否可用。发布后，新执行将使用本次内容。"
      />
      <section className="agent-workbench-release-form">
        <Space>
          <Rocket size={18} />
          <Text strong>发布当前工作流</Text>
        </Space>
        <Form
          form={form}
          layout="vertical"
          initialValues={{ channel: 'stable', environmentId: 'production' }}
          requiredMark={false}
        >
          <details>
            <summary>高级发布设置</summary>
            <Form.Item name="channel" label="发布方式">
              <Radio.Group
                className="tm-option-switch"
                optionType="button"
                buttonStyle="solid"
                options={Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </Form.Item>
          </details>
          <Form.Item name="releaseNotes" label="更新说明">
            <TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={500} showCount />
          </Form.Item>
          <details>
            <summary>发布范围与环境</summary>
            <Form.Item name="rolloutConstraints" label="发布范围规则">
              <TextArea
                autoSize={{ minRows: 2, maxRows: 5 }}
                placeholder="每行一条；留空时使用默认范围"
              />
            </Form.Item>
            <Form.Item
              name="environmentId"
              label="运行环境"
              rules={[{ required: true, whitespace: true, message: '请输入运行环境' }]}
            >
              <Input placeholder="production" maxLength={128} />
            </Form.Item>
          </details>
          {progress ? <Alert type="info" showIcon title={progress} /> : null}
          {publishError ? (
            <Alert type="error" showIcon title="工作流尚未发布" description={publishError} />
          ) : null}
          {runtime ? (
            <Alert
              type="success"
              showIcon
              title="工作流已发布"
              description="新执行将使用已发布内容。"
            />
          ) : null}
          <Button
            type="primary"
            icon={<ShieldCheck size={15} />}
            loading={publishing}
            onClick={() => void publish()}
          >
            校验并发布
          </Button>
        </Form>
      </section>
      <section className="agent-workbench-release-form">
        <Space>
          <Text strong>发布记录</Text>
          <Tag>{releases.length} 个</Tag>
        </Space>
        {loadingHistory ? (
          <Spin />
        ) : releases.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无发布记录" />
        ) : (
          <div className="agent-workbench-release-items">
            {releases.map((release) => (
              <div key={release.id} className="agent-workbench-release-item">
                <div>
                  <Space>
                    <Tag color={release.channel === 'stable' ? 'green' : 'blue'}>
                      {CHANNEL_LABELS[release.channel]}
                    </Tag>
                    {release.revoked ? <Tag>已撤销</Tag> : null}
                  </Space>
                  <Text type="secondary">
                    {`${release.releaseNotes || '无更新说明'} · ${formatFullDateTime(
                      release.createdAt
                    )}${
                      release.revoked
                        ? ` · 撤销：${release.revocationReasonCode || '未说明'} · ${
                            release.revokedAt ? formatFullDateTime(release.revokedAt) : '时间未知'
                          }`
                        : ''
                    }`}
                  </Text>
                </div>
                {release.revoked ? null : (
                  <Popconfirm
                    title="撤销这个发布？"
                    description="新执行将不再使用该发布，历史记录仍会保留。"
                    okText="确认撤销"
                    cancelText="取消"
                    onConfirm={() => revoke(release)}
                  >
                    <Button danger type="link" loading={revokingId === release.id}>
                      撤销
                    </Button>
                  </Popconfirm>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </Drawer>
  );
}

function isFormValidationError(value: unknown): value is { errorFields: unknown[] } {
  return Boolean(value && typeof value === 'object' && 'errorFields' in value);
}
