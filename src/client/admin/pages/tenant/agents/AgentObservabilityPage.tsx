import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ApiError,
  createClientIdempotencyKey,
  type WorkflowExecutionView
} from '@keeco/shared/api';
import { uploadAgentAttachment } from '@keeco/shared/api/agentAttachments';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useResolveUnknownEffect,
  useRuntimeExecutionObservation,
  useRuntimeExecutionPages,
  useUnknownEffectResolutionCandidate
} from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  workflowExecutionStatusPresentation,
  workflowFailurePresentation
} from '@keeco/shared/authoring/agentWorkflow/model/workflowExecutionPresentation';

const { Text } = Typography;

interface ResolutionFormValues {
  outcome: 'confirmed_applied' | 'confirmed_not_applied';
  receiptRef: string;
  receiptDigest: string;
  reason: string;
}

function resolutionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return '你没有工作流执行管理权限，无法提交最终裁决';
    if (error.status === 404) return '这条不确定效果证据已不存在，请刷新后重试';
    if (error.status === 409) return '效果证据已变化或已被裁决，请刷新后查看最新状态';
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return '最终裁决未提交，请稍后重试';
}

function UnknownEffectResolutionModal({
  executionId,
  onClose,
  onSettled
}: {
  executionId?: string;
  onClose: () => void;
  onSettled: () => void | Promise<unknown>;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<ResolutionFormValues>();
  const observationQuery = useRuntimeExecutionObservation(executionId, {
    enabled: Boolean(executionId),
    refetchInterval: false
  });
  const unknownEffects = useMemo(
    () => observationQuery.data?.effects.filter((effect) => effect.status === 'unknown') ?? [],
    [observationQuery.data?.effects]
  );
  const [receiptName, setReceiptName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [effectId, setEffectId] = useState<string>();
  const [resolutionKey, setResolutionKey] = useState('');
  const candidateQuery = useUnknownEffectResolutionCandidate(executionId, effectId, {
    enabled: Boolean(executionId && effectId)
  });
  const resolutionMutation = useResolveUnknownEffect();

  useEffect(() => {
    if (!executionId) {
      setEffectId(undefined);
      setResolutionKey('');
      form.resetFields();
      return;
    }
    if (unknownEffects.length > 0 && !unknownEffects.some((effect) => effect.id === effectId)) {
      setEffectId(unknownEffects[0].id);
    }
  }, [effectId, executionId, form, unknownEffects]);

  useEffect(() => {
    if (!effectId) return;
    setReceiptName('');
    setResolutionKey(createClientIdempotencyKey('effect-resolution'));
    form.resetFields();
  }, [effectId, form]);

  const submit = async () => {
    const candidate = candidateQuery.data;
    if (!executionId || !candidate || !resolutionKey) return;
    try {
      if (uploading) return;
      const values = await form.validateFields();
      await resolutionMutation.mutateAsync({
        executionId,
        body: {
          effectKey: candidate.effectKey,
          resolutionKey,
          outcome: values.outcome,
          expectedVersion: candidate.version,
          expectedFenceToken: candidate.fenceToken,
          expectedRequestDigest: candidate.requestDigest,
          expectedProviderRef: candidate.providerRef,
          receiptRef: values.receiptRef.trim(),
          receiptDigest: values.receiptDigest.trim(),
          reason: values.reason.trim()
        }
      });
      message.success('核验结果和回执已保存');
      await onSettled();
      onClose();
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      message.error(resolutionErrorMessage(error));
    }
  };

  const candidate = candidateQuery.data;
  return (
    <Modal
      title="裁决不确定的外部效果"
      open={Boolean(executionId)}
      onCancel={onClose}
      onOk={submit}
      okText="提交最终裁决"
      cancelText="取消"
      okButtonProps={{
        disabled: !candidate || observationQuery.isLoading || candidateQuery.isLoading,
        loading: resolutionMutation.isPending || uploading
      }}
      destroyOnHidden
    >
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        title="核验外部系统的执行结果"
        description="选择实际结果并上传回执。当前执行已停止，提交核验结果会保留记录。"
      />
      {observationQuery.error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          title="不确定效果列表加载失败"
          description={resolutionErrorMessage(observationQuery.error)}
        />
      ) : null}
      {!observationQuery.isLoading && unknownEffects.length === 0 ? (
        <Alert
          type="info"
          showIcon
          title="当前执行没有待裁决的不确定效果"
          description="它可能已被其他管理员裁决，请刷新运行概览。"
        />
      ) : null}
      {unknownEffects.length > 0 ? (
        <>
          <Form.Item label="待裁决效果">
            <Select
              value={effectId}
              onChange={setEffectId}
              options={unknownEffects.map((effect) => ({
                value: effect.id,
                label: `${effect.id} · 第 ${effect.attemptNumber} 次尝试`
              }))}
            />
          </Form.Item>
          {candidateQuery.error ? (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 16 }}
              title="精确效果证据加载失败"
              description={resolutionErrorMessage(candidateQuery.error)}
            />
          ) : null}
          {candidate ? (
            <Card size="small" style={{ marginBottom: 16 }}>
              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                <Text>Provider：{candidate.providerRef}</Text>
                <Text>尝试次数：{candidate.attemptNumber}</Text>
              </Space>
            </Card>
          ) : null}
          <Form<ResolutionFormValues>
            form={form}
            layout="vertical"
            initialValues={{ outcome: 'confirmed_applied' }}
          >
            <Form.Item
              name="outcome"
              label="核验结论"
              rules={[{ required: true, message: '请选择核验结论' }]}
            >
              <Select
                options={[
                  { value: 'confirmed_applied', label: '已确认生效' },
                  { value: 'confirmed_not_applied', label: '已确认未生效' }
                ]}
              />
            </Form.Item>
            <Form.Item
              label="外部回执文件"
              required
              extra={receiptName || '上传外部系统的回执或核验记录。'}
            >
              <Input
                type="file"
                aria-label="外部回执文件"
                disabled={uploading || resolutionMutation.isPending}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setUploading(true);
                  form.setFieldsValue({ receiptRef: undefined, receiptDigest: undefined });
                  setReceiptName('');
                  try {
                    const receipt = await uploadAgentAttachment(file);
                    form.setFieldsValue({
                      receiptRef: `agent-attachment:${receipt.id}`,
                      receiptDigest: receipt.contentDigest
                    });
                    setReceiptName(receipt.name);
                  } catch (error) {
                    void message.error(resolutionErrorMessage(error));
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </Form.Item>
            <Form.Item
              name="receiptRef"
              hidden
              rules={[{ required: true, message: '请上传回执文件' }]}
            >
              <Input />
            </Form.Item>
            <Form.Item name="receiptDigest" hidden>
              <Input />
            </Form.Item>
            <Form.Item
              name="reason"
              label="裁决说明"
              rules={[
                { required: true, whitespace: true, message: '请说明核验依据' },
                { max: 1024, message: '裁决说明不能超过 1024 个字符' }
              ]}
            >
              <Input.TextArea rows={3} placeholder="说明核验渠道、时间和结论依据" />
            </Form.Item>
          </Form>
        </>
      ) : null}
    </Modal>
  );
}

export default function AgentObservabilityPage() {
  const executionsQuery = useRuntimeExecutionPages({ limit: 100 });
  const [resolutionExecutionId, setResolutionExecutionId] = useState<string>();
  const items = executionsQuery.items;
  const summary = useMemo(() => {
    const counts = {
      total: items.length,
      active: 0,
      waiting: 0,
      waitingKnown: true,
      failed: 0
    };
    for (const item of items) {
      if (item.status === 'queued' || item.status === 'running' || item.status === 'cancelling') {
        counts.active += 1;
      }
      if ((item.attention?.actionable ?? 0) > 0) counts.waiting += 1;
      if (['running', 'waiting', 'suspended'].includes(item.status) && !item.attention)
        counts.waitingKnown = false;
      if (item.status === 'failed' || item.status === 'dead_letter') counts.failed += 1;
    }
    return counts;
  }, [items]);

  const attentionItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.status === 'failed' ||
          item.status === 'dead_letter' ||
          (item.attention?.approvals ?? 0) + (item.attention?.questions ?? 0) > 0
      ),
    [items]
  );

  return (
    <ProPageContainer surface="admin">
      <Typography.Paragraph type="secondary">当前账号已加载的工作流执行。</Typography.Paragraph>
      {executionsQuery.error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          title="运行概览加载失败"
          description="暂时无法获取最新执行情况，请稍后重试。"
          action={
            <Button
              size="small"
              onClick={() =>
                executionsQuery.isFetchNextPageError
                  ? executionsQuery.fetchNextPage()
                  : executionsQuery.refetch()
              }
            >
              重试
            </Button>
          }
        />
      ) : null}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="已加载执行"
              value={summary.total}
              suffix="次"
              loading={executionsQuery.isLoading}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="正在进行"
              value={summary.active}
              suffix="次"
              loading={executionsQuery.isLoading}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="等待我处理"
              value={summary.waitingKnown ? summary.waiting : '待确认'}
              suffix="次"
              loading={executionsQuery.isLoading}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="失败执行"
              value={summary.failed}
              suffix="次"
              loading={executionsQuery.isLoading}
            />
          </Card>
        </Col>
      </Row>

      <Card style={{ marginTop: 16 }} title="需要关注的工作流执行">
        <Table<WorkflowExecutionView>
          rowKey="id"
          size="small"
          loading={executionsQuery.isLoading}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          scroll={{ x: 'max-content' }}
          dataSource={attentionItems}
          locale={{ emptyText: '最近没有失败或需要人工处理的执行' }}
          columns={[
            {
              title: '执行',
              dataIndex: 'id',
              minWidth: 180,
              render: (_value, row) => <Text code>{row.id}</Text>
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 130,
              render: (_value, row) => {
                const presentation = workflowExecutionStatusPresentation(row.status, row.attention);
                return <Tag color={presentation.color}>{presentation.label}</Tag>;
              }
            },
            {
              title: '问题',
              dataIndex: 'failureCode',
              minWidth: 220,
              render: (_value, row) => {
                if ((row.attention?.questions ?? 0) > 0) return <Text>等待回答</Text>;
                if ((row.attention?.approvals ?? 0) > 0) return <Text>等待审批</Text>;
                if (!row.failureCode) return <Text type="secondary">等待进一步诊断</Text>;
                const failure = workflowFailurePresentation(row.failureCode);
                return (
                  <Tooltip title={failure.guidance}>
                    <Text type="danger">{failure.title}</Text>
                  </Tooltip>
                );
              }
            },
            {
              title: '运行版本',
              dataIndex: 'runtimeRevisionId',
              minWidth: 180,
              render: (_value, row) => (
                <Text copyable={{ text: row.runtimeRevisionId }} ellipsis>
                  {row.runtimeRevisionId}
                </Text>
              )
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              width: 180,
              render: (_value, row) => formatFullDateTime(row.updatedAt)
            },
            {
              title: '操作',
              width: 150,
              render: (_value, row) =>
                row.failureCode === 'effect_outcome_unknown' ? (
                  <Button size="small" danger onClick={() => setResolutionExecutionId(row.id)}>
                    裁决外部效果
                  </Button>
                ) : row.attention?.actionable &&
                  row.runtimeAuthority === 'debug' &&
                  row.workflowId ? (
                  <Link
                    to={`/market/workflow?id=${encodeURIComponent(row.workflowId)}&execution=${encodeURIComponent(row.id)}`}
                  >
                    继续调试
                  </Link>
                ) : row.sessionId ? (
                  <Link to={`/session/${encodeURIComponent(row.sessionId)}`}>查看会话</Link>
                ) : (
                  <Text type="secondary">—</Text>
                )
            }
          ]}
        />
      </Card>

      <Button
        type="text"
        disabled={executionsQuery.isFetching}
        onClick={() => void executionsQuery.refetch()}
      >
        刷新
      </Button>
      {executionsQuery.hasNextPage ? (
        <Button
          type="text"
          loading={executionsQuery.isFetchingNextPage}
          disabled={executionsQuery.isFetching}
          onClick={() => void executionsQuery.fetchNextPage()}
        >
          加载更多
        </Button>
      ) : null}

      <UnknownEffectResolutionModal
        executionId={resolutionExecutionId}
        onClose={() => setResolutionExecutionId(undefined)}
        onSettled={() => executionsQuery.refetch()}
      />

      <Link to="../observability">查看平台告警</Link>
    </ProPageContainer>
  );
}
