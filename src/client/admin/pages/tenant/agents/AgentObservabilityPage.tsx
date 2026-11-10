import {
  Alert,
  Disclosure,
  FilePicker,
  Button,
  Empty,
  Spin,
  Descriptions,
  InlineTabs,
  Form,
  Grid,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from '@keeco/components/basic';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  ApiError,
  createClientIdempotencyKey,
  type WorkflowEffectJournalView,
  type WorkflowExecutionObservationView,
  type WorkflowExecutionView
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useRecordAttestation,
  useSavedAttestation,
  useManagedWorkflowObservation,
  useManagedWorkflowPages,
  useAttestationCandidate,
  uploadReceipt
} from './useManagedWorkflowRuns';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  workflowExecutionStatusPresentation,
  workflowNodeRuntimePresentation,
  workflowFailurePresentation
} from '@keeco/shared/authoring/agentWorkflow/model/workflowExecutionPresentation';

import { useSessionMonitorRuns } from './useSessionMonitorRuns';
import { rebaseAdminHref, useAdminRouteQuery } from '../../../routing';
import './AgentObservabilityPage.css';
const { Text } = Typography;

interface ResolutionFormValues {
  outcome: 'confirmed_applied' | 'confirmed_not_applied';
  receiptRef: string;
  receiptDigest: string;
  reason: string;
}

function pendingEffect(effect: WorkflowEffectJournalView) {
  return effect.canAttest ?? (effect.status === 'unknown' && !effect.attestation);
}

function operationName(
  observation: WorkflowExecutionObservationView | undefined,
  effect: WorkflowEffectJournalView
) {
  const node = observation?.nodeRuns?.find((item) => item.id === effect.nodeRunId);
  return node?.displayName || node?.nodeId || effect.id;
}

function resolutionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return '当前身份没有核验此操作的权限。';
    if (error.status === 404) return '这条证据已不可用，请重新读取。';
    if (error.status === 409) return '操作证据已变化或已有核验记录，请重新读取。';
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return '核验结果未保存，请重试';
}

function UnknownEffectResolutionModal({
  executionId,
  onClose,
  onSettled
}: {
  executionId?: string;
  onClose: () => void;
  onSettled: (effectId: string) => void;
}) {
  const { tid } = useAdminRouteQuery();
  const [issue, setIssue] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const [form] = Form.useForm<ResolutionFormValues>();
  const observationQuery = useManagedWorkflowObservation(executionId, false);
  const unknownEffects = useMemo(
    () => observationQuery.data?.effects.filter(pendingEffect) ?? [],
    [observationQuery.data?.effects]
  );
  const [receiptName, setReceiptName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [effectId, setEffectId] = useState<string>();
  const [resolutionKey, setResolutionKey] = useState('');
  const candidateQuery = useAttestationCandidate(executionId, effectId);
  const resolutionMutation = useRecordAttestation();
  const outcome = Form.useWatch('outcome', form);
  const reason = Form.useWatch('reason', form);
  const receipt = Form.useWatch('receiptRef', form);
  const complete = Boolean(outcome && reason?.trim() && receipt);

  useEffect(() => {
    if (!executionId) {
      setEffectId(undefined);
      setResolutionKey('');
      form.resetFields();
      return;
    }
    if (unknownEffects.length === 1 && !effectId) {
      setEffectId(unknownEffects[0].id);
    }
  }, [effectId, executionId, form, unknownEffects]);

  useEffect(() => {
    if (!effectId) return;
    setReceiptName('');
    setIssue('');
    setNeedsReview(false);
    setResolutionKey(createClientIdempotencyKey('effect-resolution'));
    form.resetFields();
  }, [effectId, form]);

  const candidate = candidateQuery.data?.effectId === effectId ? candidateQuery.data : undefined;
  const submit = async () => {
    if (
      !executionId ||
      !candidate ||
      !resolutionKey ||
      !complete ||
      needsReview ||
      uploading ||
      resolutionMutation.isPending ||
      candidateQuery.error ||
      observationQuery.error ||
      candidateQuery.isFetching ||
      !unknownEffects.some((e) => e.id === effectId)
    )
      return;
    try {
      const values = await form.validateFields();
      const result = await resolutionMutation.mutateAsync({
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
      onSettled(result.effect.effectKey);
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      setIssue(resolutionErrorMessage(error));
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) setNeedsReview(true);
    }
  };

  return (
    <Modal
      title="核验外部结果"
      overlaySize="standard"
      open={Boolean(executionId)}
      onCancel={() => {
        if (!resolutionMutation.isPending) onClose();
      }}
      onOk={submit}
      okText="保存核验结果"
      cancelText="取消"
      okButtonProps={{
        disabled:
          !complete ||
          !unknownEffects.some((e) => e.id === effectId) ||
          needsReview ||
          !candidate ||
          !!candidateQuery.error ||
          !!observationQuery.error ||
          candidateQuery.isFetching ||
          observationQuery.isLoading ||
          candidateQuery.isLoading,
        loading: resolutionMutation.isPending || uploading
      }}
      destroyOnHidden
    >
      <div className="execution-monitor-form">
        <Alert
          type="warning"
          showIcon
          title="核验外部系统的执行结果"
          description="保存结论与回执不会重新执行外部操作或继续运行。"
        />
        {issue && (
          <Alert
            type="error"
            title={issue}
            description={needsReview ? '已保留本次填写。请重新读取证据并核对后再提交。' : undefined}
            action={
              needsReview ? (
                <Button
                  onClick={async () => {
                    const observation = await observationQuery.refetch();
                    const result = await candidateQuery.refetch();
                    if (
                      !observation.error &&
                      !result.error &&
                      result.data?.effectId === effectId &&
                      observation.data?.effects.some((e) => e.id === effectId && pendingEffect(e))
                    ) {
                      setIssue('');
                      setNeedsReview(false);
                      setResolutionKey(createClientIdempotencyKey('effect-resolution'));
                    }
                  }}
                >
                  重新读取证据
                </Button>
              ) : undefined
            }
          />
        )}
        {observationQuery.error ? (
          <Alert
            type="error"
            showIcon
            title="待核验操作读取失败"
            description={resolutionErrorMessage(observationQuery.error)}
            action={<Button onClick={() => void observationQuery.refetch()}>重试</Button>}
          />
        ) : null}
        {!observationQuery.error && !observationQuery.isLoading && unknownEffects.length === 0 ? (
          <Alert
            type="info"
            showIcon
            title="当前运行没有待核验操作"
            description="请返回运行详情查看最新状态。"
          />
        ) : null}
        {unknownEffects.length > 0 || effectId ? (
          <>
            <Form.Item label="待核验操作">
              <Select
                value={effectId}
                aria-label="待核验操作"
                placeholder="选择待核验操作"
                disabled={uploading || resolutionMutation.isPending}
                onChange={setEffectId}
                options={unknownEffects.map((effect) => ({
                  value: effect.id,
                  label: `${operationName(observationQuery.data, effect)} · 第 ${effect.attemptNumber} 次尝试`
                }))}
              />
            </Form.Item>
            {candidateQuery.error ? (
              <Alert
                type="error"
                showIcon
                title="所选操作证据读取失败"
                description={resolutionErrorMessage(candidateQuery.error)}
                action={<Button onClick={() => void candidateQuery.refetch()}>重试</Button>}
              />
            ) : null}
            {candidate ? (
              <div>
                <Space orientation="vertical" size="small">
                  <Text>操作来源：{candidate.providerRef}</Text>
                  <Text>尝试次数：{candidate.attemptNumber}</Text>
                  <Disclosure>
                    <Disclosure.Summary>操作证据</Disclosure.Summary>
                    <div>操作 ID：{candidate.effectId}</div>
                    <div>请求摘要：{candidate.requestDigest}</div>
                    <div>执行代次：{candidate.fenceToken}</div>
                  </Disclosure>
                </Space>
              </div>
            ) : null}
            <Form<ResolutionFormValues>
              form={form}
              layout="vertical"
              disabled={!candidate || resolutionMutation.isPending}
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
                <FilePicker
                  showSelection={false}
                  aria-label="外部回执文件"
                  disabled={!candidate || uploading || resolutionMutation.isPending}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    setUploading(true);
                    event.target.value = '';
                    form.setFieldsValue({ receiptRef: undefined, receiptDigest: undefined });
                    setReceiptName('');
                    try {
                      const receipt = await uploadReceipt(file, tid);
                      if (!needsReview) setIssue('');
                      form.setFieldsValue({
                        receiptRef: `agent-attachment:${receipt.id}`,
                        receiptDigest: receipt.contentDigest
                      });
                      setReceiptName(receipt.name);
                    } catch (error) {
                      setIssue(error instanceof Error ? error.message : '回执上传失败，请重试');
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
                label="核验依据"
                rules={[
                  { required: true, whitespace: true, message: '请说明核验依据' },
                  { max: 1024, message: '核验依据不能超过 1024 个字符' }
                ]}
              >
                <Input.TextArea rows={3} placeholder="说明核验渠道、时间和结论依据" />
              </Form.Item>
            </Form>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

function SavedAttestation({ id, effectId, back }: { id: string; effectId: string; back: string }) {
  const receipt = useSavedAttestation(id, effectId);
  const observation = useManagedWorkflowObservation(id, false);
  const error = receipt.error || observation.error;
  if (error)
    return (
      <Alert
        type="error"
        title="核验记录读取失败"
        description={error.message}
        action={
          <Button
            onClick={() => {
              void receipt.refetch();
              void observation.refetch();
            }}
          >
            重试
          </Button>
        }
      />
    );
  if (!receipt.data || !observation.data) return <Spin />;
  const { resolution, file } = receipt.data;
  const run = observation.data.execution;
  return (
    <>
      <Alert
        type="success"
        title="核验结果已保存"
        description="已记录结论和回执。本次核验不会重放操作或继续运行。"
      />
      <Descriptions
        title="核验记录"
        column={1}
        size="small"
        items={[
          { key: 'target', label: '操作 ID', children: effectId },
          {
            key: 'outcome',
            label: '结论',
            children: resolution.outcome === 'confirmed_applied' ? '已确认生效' : '已确认未生效'
          },
          { key: 'actor', label: '核验人', children: resolution.resolvedByUserId },
          { key: 'time', label: '核验时间', children: formatFullDateTime(resolution.createdAt) },
          {
            key: 'receipt',
            label: '回执',
            children: file
              ? file.name + (file.sizeBytes !== undefined ? ' · ' + file.sizeBytes + ' B' : '')
              : resolution.receiptRef
          },
          { key: 'reason', label: '依据', children: resolution.reason },
          {
            key: 'state',
            label: '执行状态',
            children: workflowExecutionStatusPresentation(run.status).label
          }
        ]}
      />
      <Link to={back}>返回运行详情</Link>
      <Descriptions
        title="运行记录"
        column={1}
        size="small"
        items={[
          { key: 'id', label: '运行 ID', children: id },
          { key: 'revision', label: '执行修订 ID', children: run.runtimeRevisionId || '未返回' },
          { key: 'deadline', label: '截止时间', children: formatFullDateTime(run.deadline) },
          { key: 'updated', label: '最近更新', children: formatFullDateTime(run.updatedAt) }
        ]}
      />
    </>
  );
}

function RunEvidence({
  id,
  onVerify,
  receiptLink
}: {
  id: string;
  onVerify: (id: string) => void;
  receiptLink: (effectId: string) => string;
}) {
  const observation = useManagedWorkflowObservation(id);
  if (observation.error)
    return (
      <Alert
        type="error"
        title="运行证据读取失败"
        description={observation.error.message}
        action={<Button onClick={() => void observation.refetch()}>重试</Button>}
      />
    );
  if (!observation.data) return <Spin />;
  const { execution, nodeRuns, effects } = observation.data;
  const status = workflowExecutionStatusPresentation(execution.status, execution.attention);
  const failure = execution.failureCode ? workflowFailurePresentation(execution.failureCode) : null;
  return (
    <div className="execution-monitor-form">
      <header>
        <strong>{execution.workflowId || execution.id}</strong>{' '}
        <Tag color={status.color}>{status.label}</Tag>
      </header>
      {failure && <Alert type="warning" title={failure.title} description={failure.guidance} />}
      <Descriptions
        size="small"
        column={{ xs: 1, md: 2 }}
        items={[
          { key: 'id', label: '运行 ID', children: execution.id },
          {
            key: 'revision',
            label: '执行修订 ID',
            children: execution.runtimeRevisionId || '未返回'
          },
          { key: 'start', label: '开始时间', children: formatFullDateTime(execution.createdAt) },
          {
            key: 'deadline',
            label: '截止时间',
            children: execution.deadline ? formatFullDateTime(execution.deadline) : '未返回'
          },
          { key: 'updated', label: '最近更新', children: formatFullDateTime(execution.updatedAt) },
          {
            key: 'cancel',
            label: '取消请求',
            children: execution.cancelRequestedAt
              ? formatFullDateTime(execution.cancelRequestedAt)
              : '未记录'
          }
        ]}
      />
      <strong>执行过程</strong>
      {nodeRuns.length ? (
        <ol className="execution-monitor-evidence">
          {nodeRuns.map((n) => (
            <li key={n.id}>
              <strong>{n.displayName || n.nodeId}</strong> ·{' '}
              {workflowNodeRuntimePresentation(n.status).label} · 第 {n.attemptNumber} 次尝试
              <div>
                {formatFullDateTime(n.startedAt)}
                {n.completedAt && <> → {formatFullDateTime(n.completedAt)}</>}
              </div>
              {n.failureCode && <div>{workflowFailurePresentation(n.failureCode).title}</div>}
            </li>
          ))}
        </ol>
      ) : (
        <Empty description="暂无节点执行证据" />
      )}
      {effects.length > 0 && (
        <ul className="execution-monitor-evidence">
          {effects.map((e) => (
            <li key={e.id}>
              {operationName(observation.data, e)} · 第 {e.attemptNumber} 次尝试 ·{' '}
              {e.attestation
                ? e.attestation.outcome === 'confirmed_applied'
                  ? '已核验发生'
                  : '已核验未发生'
                : e.status === 'unknown'
                  ? '外部结果待核验'
                  : e.status}
              {e.attestation && (
                <div>
                  {e.attestation.reason} · {e.attestation.decidedBy} ·{' '}
                  {formatFullDateTime(e.attestation.decidedAt)} ·{' '}
                  <Link to={receiptLink(e.id)}>查看核验记录</Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {effects.some(pendingEffect) && <Button onClick={() => onVerify(id)}>核验外部结果</Button>}
    </div>
  );
}

interface RunRow {
  id: string;
  kind: 'workflow' | 'session';
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  revision?: string | null;
  reason?: string;
  attention: boolean;
  sessionId?: string;
  workflow?: WorkflowExecutionView;
}
const nativeStatuses: Record<string, string> = {
  pending: 'queued',
  canceling: 'cancelling',
  canceled: 'cancelled'
};

export default function AgentObservabilityPage() {
  const { tid } = useAdminRouteQuery();
  const compact = Grid.useBreakpoint().lg === false;
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'attention' ? 'attention' : 'all';
  const search = params.get('q') ?? '';
  const executionId = params.get('execution');
  const statusFilter = params.get('status') ?? '';
  const sourceFilter = params.get('source') ?? '';
  const period = params.get('period') || '';
  const cutoff =
    period === '24h' ? Date.now() - 86400000 : period === '7d' ? Date.now() - 7 * 86400000 : 0;
  const [paused, setPaused] = useState(false);
  const workflow = useManagedWorkflowPages(!paused && !executionId);
  const native = useSessionMonitorRuns(tid, !paused && !executionId);
  const [resolutionExecutionId, setResolutionExecutionId] = useState<string>();
  const workflowRows: RunRow[] = (
    workflow.error instanceof ApiError && [401, 403].includes(workflow.error.status)
      ? []
      : workflow.items
  )
    .filter((w) => !tid || w.tenantId === tid)
    .map((w) => ({
      id: w.id,
      kind: 'workflow',
      title: w.workflowId || w.id,
      status: w.status,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      revision: w.runtimeRevisionId,
      sessionId: w.sessionId,
      reason: w.pendingAttestations
        ? '外部结果待核验'
        : w.attention?.questions
          ? '等待回答'
          : w.attention?.approvals
            ? '等待审批'
            : w.failureCode
              ? workflowFailurePresentation(w.failureCode).title
              : undefined,
      attention:
        Boolean(w.pendingAttestations) ||
        ['failed', 'dead_letter', 'cancelling'].includes(w.status) ||
        !!(w.attention?.approvals || w.attention?.questions),
      workflow: w
    }));
  const sessionRows: RunRow[] = (
    native.error instanceof ApiError && [401, 403].includes(native.error.status) ? [] : native.items
  ).map((r) => ({
    id: r.id,
    kind: 'session',
    title: r.title || r.id,
    status: nativeStatuses[r.status] ?? r.status,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    revision: r.runtimeRevisionId,
    sessionId: r.sessionId,
    reason: r.awaitsAnswer
      ? '等待回答'
      : r.awaitsApproval
        ? '等待授权'
        : r.status === 'canceling'
          ? '停止未确认'
          : r.failureCode || undefined,
    attention: r.awaitsAnswer || r.awaitsApproval || ['failed', 'canceling'].includes(r.status)
  }));
  const rows = [...workflowRows, ...sessionRows]
    .filter(
      (r) =>
        (view === 'all' || r.attention) &&
        (!statusFilter || r.status === statusFilter) &&
        (!sourceFilter || r.kind === sourceFilter) &&
        (!cutoff || Date.parse(r.createdAt) >= cutoff) &&
        [r.id, r.title, r.sessionId, r.revision].some((v) =>
          v?.toLowerCase().includes(search.trim().toLowerCase())
        )
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: key === 'q' });
  };
  const sessionHref = (row: RunRow) =>
    rebaseAdminHref(
      '/tenant/session-monitor?' +
        new URLSearchParams({
          tid,
          session: row.sessionId!,
          ...(row.kind === 'session' ? { run: row.id } : {})
        }),
      pathname
    );
  const rowAction = (r: RunRow) =>
    r.workflow &&
    (r.workflow.pendingAttestations ??
      Number(r.workflow.failureCode === 'effect_outcome_unknown')) > 0 ? (
      <Button type="link" onClick={() => setResolutionExecutionId(r.id)}>
        核验外部结果
      </Button>
    ) : r.workflow?.attention?.actionable &&
      r.workflow.runtimeAuthority === 'debug' &&
      r.workflow.workflowId ? (
      <Link
        to={
          '/market/workflow?' + new URLSearchParams({ id: r.workflow.workflowId, execution: r.id })
        }
      >
        继续调试
      </Link>
    ) : r.kind === 'workflow' && r.sessionId ? (
      <Link state={{ monitorRunList: params.toString() }} to={sessionHref(r)}>
        查看会话
      </Link>
    ) : null;
  const duration = (r: RunRow) => {
    const terminal = ['succeeded', 'failed', 'dead_letter', 'cancelled'].includes(r.status);
    const ms = (terminal ? Date.parse(r.updatedAt) : Date.now()) - Date.parse(r.createdAt);
    return ms >= 0 ? (ms / 1000).toFixed(1) + ' s' : '未返回';
  };
  const sourceLabel = (r: RunRow) =>
    r.kind === 'session'
      ? '会话'
      : r.workflow?.runtimeAuthority === 'debug'
        ? '工作流 · 调试'
        : r.workflow?.runtimeAuthority === 'production'
          ? '工作流 · 生产'
          : '工作流';
  const reasonLabel = (r: RunRow) =>
    r.reason ||
    (['running', 'waiting', 'suspended'].includes(r.status) && r.workflow && !r.workflow.attention
      ? '待确认'
      : '未记录');
  const runParams = (id?: string, receipt?: string) => {
    const next = new URLSearchParams(params);
    if (receipt) next.set('receipt', receipt);
    else next.delete('receipt');
    if (id) next.set('execution', id);
    else next.delete('execution');
    return next.toString();
  };
  const rowTitle = (r: RunRow) =>
    r.kind === 'session' ? (
      <Link state={{ monitorRunList: params.toString() }} to={sessionHref(r)}>
        {r.title}
      </Link>
    ) : (
      <Link to={{ pathname, search: runParams(r.id) }}>{r.title}</Link>
    );
  const modal = resolutionExecutionId && (
    <UnknownEffectResolutionModal
      key={tid + resolutionExecutionId}
      executionId={resolutionExecutionId}
      onClose={() => setResolutionExecutionId(undefined)}
      onSettled={(effectId) => {
        setParams(runParams(resolutionExecutionId, effectId));
        setResolutionExecutionId(undefined);
        void workflow.refetch();
      }}
    />
  );
  if (executionId)
    return (
      <ProPageContainer surface="admin">
        <section className="execution-monitor-form">
          <Link to={{ pathname, search: runParams() }}>返回运行列表</Link>
          {params.get('receipt') ? (
            <SavedAttestation
              key={tid + executionId + params.get('receipt')}
              id={executionId}
              effectId={params.get('receipt')!}
              back={'?' + runParams(executionId)}
            />
          ) : (
            <RunEvidence
              id={executionId}
              onVerify={setResolutionExecutionId}
              receiptLink={(effectId) => '?' + runParams(executionId, effectId)}
            />
          )}
          {modal}
        </section>
      </ProPageContainer>
    );
  return (
    <ProPageContainer surface="admin">
      <section className="execution-monitor-form">
        <h2>运行记录</h2>
        <InlineTabs
          activeKey={view}
          onChange={(v) => update('view', v)}
          items={[
            { key: 'all', label: '全部运行' },
            { key: 'attention', label: '需要处理' }
          ]}
        />
        <div className="execution-monitor-toolbar">
          <Input.Search
            allowClear
            aria-label="筛选已加载的运行"
            placeholder="运行、会话或版本"
            value={search}
            onChange={(e) => update('q', e.target.value)}
          />
          <Select
            aria-label="运行状态"
            value={statusFilter}
            onChange={(value) => update('status', value)}
            options={[
              '',
              'queued',
              'running',
              'cancelling',
              'cancelled',
              'succeeded',
              'failed',
              'dead_letter'
            ].map((value) => ({
              value,
              label: value ? workflowExecutionStatusPresentation(value).label : '全部状态'
            }))}
          />
          <Select
            aria-label="运行类型"
            value={sourceFilter}
            onChange={(value) => update('source', value)}
            options={[
              { value: '', label: '全部类型' },
              { value: 'session', label: '会话' },
              { value: 'workflow', label: '工作流' }
            ]}
          />
          <Select
            aria-label="开始时间"
            value={period}
            onChange={(value) => update('period', value)}
            options={[
              { value: '', label: '全部时间' },
              { value: '24h', label: '最近 24 小时' },
              { value: '7d', label: '最近 7 天' }
            ]}
          />
          <Button type="text" onClick={() => setPaused(!paused)}>
            {paused ? '恢复刷新' : '暂停刷新'}
          </Button>
          <Button
            type="text"
            onClick={() => {
              void workflow.refetch();
              void native.refetch();
            }}
          >
            刷新
          </Button>
          <Text type="secondary">
            已加载 {workflowRows.length + sessionRows.length} 条 ·{' '}
            {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </Text>
        </div>
        {[
          { key: 'workflow', label: '工作流', source: workflow },
          { key: 'session', label: '会话', source: native }
        ].map(
          ({ key, label, source }) =>
            source.error && (
              <Alert
                key={key}
                type="error"
                title={label + '运行读取失败'}
                description={source.error.message}
                action={
                  <Button
                    onClick={() =>
                      void (source.isFetchNextPageError ? source.fetchNextPage() : source.refetch())
                    }
                  >
                    重试
                  </Button>
                }
              />
            )
        )}
        <Table<RunRow>
          rowKey={(r) => r.kind + ':' + r.id}
          size="small"
          dataSource={rows}
          loading={workflow.isLoading || native.isLoading}
          scroll={compact ? undefined : { x: 'max-content' }}
          showHeader={!compact}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          locale={{
            emptyText:
              workflow.error || native.error
                ? '当前没有可显示的运行'
                : view === 'attention'
                  ? '已加载记录中没有需要处理的运行'
                  : search
                    ? '没有匹配的运行'
                    : '暂无运行记录'
          }}
          columns={
            compact
              ? [
                  {
                    title: '运行',
                    render: (_, r) => (
                      <div className="execution-monitor-record">
                        <div>
                          {rowTitle(r)} · {sourceLabel(r)}
                        </div>
                        <span>
                          {
                            workflowExecutionStatusPresentation(r.status, r.workflow?.attention)
                              .label
                          }{' '}
                          · 历时 {duration(r)}
                        </span>
                        <span>
                          {reasonLabel(r)} · {r.revision || '版本未返回'}
                        </span>
                        <Text type="secondary">
                          开始 {formatFullDateTime(r.createdAt)} · 更新{' '}
                          {formatFullDateTime(r.updatedAt)}
                        </Text>
                        {rowAction(r)}
                      </div>
                    )
                  }
                ]
              : [
                  {
                    title: '运行 / 版本',
                    render: (_, r) => (
                      <div className="execution-monitor-cell">
                        {rowTitle(r)}
                        <Text type="secondary">{r.revision || '版本未返回'}</Text>
                      </div>
                    )
                  },
                  {
                    title: '状态',
                    render: (_, r) => {
                      const p = workflowExecutionStatusPresentation(
                        r.status,
                        r.workflow?.attention
                      );
                      return <Tag color={p.color}>{p.label}</Tag>;
                    }
                  },
                  {
                    title: '当前节点 / 原因',
                    render: (_, r) => reasonLabel(r)
                  },
                  {
                    title: '发起来源',
                    render: (_, r) => sourceLabel(r)
                  },
                  {
                    title: '开始 / 最近更新',
                    render: (_, r) => (
                      <div className="execution-monitor-cell">
                        <time>{formatFullDateTime(r.createdAt)}</time>
                        <time>{formatFullDateTime(r.updatedAt)}</time>
                      </div>
                    )
                  },
                  {
                    title: '历时',
                    render: (_, r) => duration(r)
                  },
                  {
                    title: '操作',
                    render: (_, r) => rowAction(r)
                  }
                ]
          }
        />
        {(native.hasNextPage || workflow.hasNextPage) && (
          <Button
            type="text"
            loading={native.isFetchingNextPage || workflow.isFetchingNextPage}
            onClick={() => {
              if (native.hasNextPage) void native.fetchNextPage();
              if (workflow.hasNextPage) void workflow.fetchNextPage();
            }}
          >
            加载更多
          </Button>
        )}
        {modal}
      </section>
    </ProPageContainer>
  );
}
