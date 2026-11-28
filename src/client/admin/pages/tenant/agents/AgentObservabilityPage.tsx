import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import { StateIcon, StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import {
  Alert,
  copyTextToClipboard,
  FilePicker,
  Button,
  Empty,
  Descriptions,
  InlineTabs,
  Form,
  Grid,
  Input,
  Modal,
  Select,
  Table
} from '@keeco/components/basic';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  ApiError,
  apiGet,
  createClientIdempotencyKey,
  type WorkflowEffectJournalView,
  type WorkflowExecutionObservationView,
  type WorkflowExecutionView
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { presentWorkflowActivity } from '@keeco/plugins/sessions/client/workflowActivityPresentation';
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
  workflowFailurePresentation
} from '@keeco/plugins/authoring/client/agentWorkflow/model/workflowExecutionPresentation';
import { buildSessionTrace, type SessionTracePair } from './sessionTraceReading';
import type { MonitorEvent } from './sessionMonitorEvents';
import { useSessionMonitorRuns, type SessionMonitorRun } from './useSessionMonitorRuns';
import { rebaseAdminHref, useAdminRouteQuery } from '../../../routing';
import './AgentObservabilityPage.css';

interface ResolutionFormValues {
  outcome: 'confirmed_applied' | 'confirmed_not_applied';
  receiptRef: string;
  receiptDigest: string;
  reason: string;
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
  ownerName?: string | null;
  ownerEmail?: string | null;
  round?: number | null;
  cancelRequestedAt?: string | null;
  awaitsApproval?: boolean;
  awaitsAnswer?: boolean;
  workflow?: WorkflowExecutionView;
}

const nativeStatuses: Record<string, string> = {
  pending: 'queued',
  canceling: 'cancelling',
  canceled: 'cancelled'
};
const triggerLabels: Record<string, string> = {
  manual: '手动触发',
  schedule: '定时触发',
  event: '事件触发',
  http: 'HTTP',
  webhook: 'HTTP',
  queue: '排队触发',
  agent_call: '会话调用'
};
const pairKinds: Record<SessionTracePair['kind'], string> = {
  model: '模型请求',
  tool: '工具',
  agent: '子智能体',
  user: '用户',
  record: '记录'
};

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

function fileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function dateParts(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const time = date.toLocaleTimeString('zh-CN', { hour12: false });
  return { stamp: `${month}-${day} ${time}`, time };
}

function zoneLabel(date = new Date()) {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  return `UTC${sign}${hours}${minutes ? ':' + String(minutes).padStart(2, '0') : ''}`;
}

function formatElapsed(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return '未返回';
  if (ms < 60000) {
    const seconds = ms / 1000;
    return `${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(2)} s`;
  }
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)} m ${total % 60} s`;
}

function elapsedMs(row: RunRow) {
  const terminal = ['succeeded', 'failed', 'dead_letter', 'cancelled', 'canceled'].includes(
    row.status
  );
  return (terminal ? Date.parse(row.updatedAt) : Date.now()) - Date.parse(row.createdAt);
}

function cancelPending(row: RunRow) {
  return (
    row.status === 'cancelling' ||
    row.status === 'canceling' ||
    ((row.status === 'running' || row.status === 'waiting') && Boolean(row.cancelRequestedAt))
  );
}

function listStatus(row: RunRow) {
  if (
    row.awaitsApproval ||
    (row.workflow?.attention?.approvals && row.workflow.attention.actionable > 0)
  )
    return '等待授权';
  if (row.workflow?.attention?.approvals) return '等待他人';
  if (row.awaitsAnswer || row.workflow?.attention?.questions) return '等待回答';
  if (cancelPending(row)) return '取消中';
  if (row.status === 'cancelled' || row.status === 'canceled') return '已取消';
  if (row.status === 'dead_letter') return '需要人工处理';
  if (row.status === 'failed') return '失败';
  if (row.status === 'succeeded') return '成功';
  if (row.status === 'queued' || row.status === 'pending') return '排队中';
  if (row.status === 'running' || row.status === 'waiting' || row.status === 'suspended')
    return '运行中';
  return workflowExecutionStatusPresentation(row.status, row.workflow?.attention).label;
}

function needsVerification(row: RunRow) {
  return (
    Boolean(row.workflow?.pendingAttestations) ||
    row.workflow?.failureCode === 'effect_outcome_unknown' ||
    row.reason === '外部结果待核验'
  );
}

function activityLines(row: RunRow) {
  if (cancelPending(row)) return { node: '当前步骤', reason: '已发送取消请求' };
  if (row.status === 'cancelled' || row.status === 'canceled')
    return { node: '当前步骤', reason: '已取消' };
  if (needsVerification(row)) return { node: '外部操作', reason: '外部结果不确定' };
  if (row.awaitsApproval || row.workflow?.attention?.approvals)
    return {
      node: '等待授权',
      reason:
        row.workflow?.attention && row.workflow.attention.actionable < 1
          ? '等待他人处理'
          : '尚未执行'
    };
  if (row.awaitsAnswer || row.workflow?.attention?.questions)
    return { node: '等待回答', reason: '等待发起人回答' };
  if (row.status === 'queued' || row.status === 'pending')
    return { node: '等待调度', reason: '尚未开始' };
  if (
    ['running', 'waiting', 'suspended'].includes(row.status) &&
    row.workflow &&
    !row.workflow.attention
  )
    return { node: '执行中', reason: '待确认' };
  if (row.status === 'running') return { node: '执行中', reason: '仍在运行' };
  if (row.status === 'succeeded') return { node: '已完成', reason: '已返回结果' };
  if (row.reason) return { node: '当前步骤', reason: row.reason };
  return { node: '当前步骤', reason: '未记录' };
}

function phaseNote(row: RunRow) {
  if (cancelPending(row)) return '等待停止确认';
  if (row.status === 'queued' || row.status === 'pending') return '排队';
  if (row.attention && ['running', 'waiting', 'suspended'].includes(row.status)) return '含等待';
  if (['running', 'waiting', 'suspended'].includes(row.status)) return '仍在运行';
  if (row.kind === 'workflow' && (row.status === 'failed' || row.status === 'dead_letter'))
    return '已停止';
  if (['succeeded', 'failed', 'cancelled', 'canceled'].includes(row.status)) return '已结束';
  return '';
}

function versionLine(row: Pick<RunRow, 'kind' | 'revision' | 'round' | 'workflow'>) {
  if (row.kind === 'session') {
    const round = Number(row.round);
    return Number.isInteger(round) && round > 0 ? `会话运行 · 第 ${round} 轮` : '会话运行';
  }
  const mode =
    row.workflow?.runtimeAuthority === 'debug'
      ? '调试'
      : row.workflow?.runtimeAuthority === 'production'
        ? '生产'
        : '';
  const revision =
    row.revision && !row.revision.startsWith('sha256:') ? row.revision : '版本未返回';
  return ['工作流', mode, revision].filter(Boolean).join(' · ');
}

function sourceLines(row: RunRow) {
  if (row.kind === 'session')
    return [row.ownerName || row.ownerEmail || '发起人未返回', '会话消息'];
  const channel = row.workflow?.triggerKind ? triggerLabels[row.workflow.triggerKind] : '';
  return [channel || '来源未返回'];
}

function timeNote(row: RunRow) {
  const updated = dateParts(row.updatedAt);
  const terminal = ['succeeded', 'failed', 'dead_letter', 'cancelled', 'canceled'].includes(
    row.status
  );
  if (row.kind === 'session' && terminal) return '会话结束';
  return updated ? `更新 ${updated.time}` : '更新未返回';
}

function executionStateLabel(status: string) {
  if (status === 'cancelling' || status === 'canceling') return '取消中';
  if (status === 'cancelled' || status === 'canceled') return '已取消';
  if (status === 'dead_letter') return '需要人工处理';
  if (status === 'failed') return '失败';
  if (status === 'succeeded') return '成功';
  if (status === 'queued' || status === 'pending') return '排队中';
  if (status === 'running' || status === 'waiting' || status === 'suspended') return '运行中';
  return workflowExecutionStatusPresentation(status).label;
}

function cancelFact(status: string, requestedAt?: string | null) {
  if (status === 'cancelled' || status === 'canceled') return '已取消';
  if (status === 'cancelling' || status === 'canceling') return '已发送取消请求，停止尚未确认';
  if (requestedAt) return '已记录取消请求，当前状态尚未取消';
  return '未取消';
}

function cardTone(status: string) {
  if (['succeeded', 'success', 'compensated', 'confirmed_applied'].includes(status))
    return 'success';
  if (['failed', 'timed_out', 'error'].includes(status)) return 'error';
  if (['unknown', 'waiting', 'cancelling', 'canceling'].includes(status)) return 'warning';
  if (status === 'running') return 'info';
  return 'muted';
}

function effectLabel(effect: WorkflowEffectJournalView) {
  if (effect.attestation)
    return effect.attestation.outcome === 'confirmed_applied' ? '已核验发生' : '已核验未发生';
  if (effect.status === 'unknown' || pendingEffect(effect)) return '结果不确定';
  return effect.status;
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
    () => (observationQuery.data?.effects ?? []).filter(pendingEffect),
    [observationQuery.data?.effects]
  );
  const [receiptName, setReceiptName] = useState('');
  const [receiptSize, setReceiptSize] = useState<number>();
  const [uploading, setUploading] = useState(false);
  const [effectId, setEffectId] = useState<string>();
  const selectedEffectId = useRef<string | undefined>(undefined);
  const [resolutionKey, setResolutionKey] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const candidateQuery = useAttestationCandidate(executionId, effectId);
  const resolutionMutation = useRecordAttestation();
  const outcome = Form.useWatch('outcome', form);
  const reason = Form.useWatch('reason', form);
  const receipt = Form.useWatch('receiptRef', form);
  const drafts = useManagementDraft(
    Boolean(executionId && (outcome || reason || receipt || receiptName)),
    resolutionMutation.isPending || uploading
  );
  const complete = Boolean(outcome && reason?.trim() && receipt);
  const selected = unknownEffects.find((effect) => effect.id === effectId);

  useEffect(() => {
    if (!executionId) {
      setEffectId(undefined);
      setResolutionKey('');
      setReceiptName('');
      setReceiptSize(undefined);
      form.resetFields();
      return;
    }
    if (unknownEffects.length === 1 && !effectId) setEffectId(unknownEffects[0]!.id);
  }, [effectId, executionId, form, unknownEffects]);

  useEffect(() => {
    if (!effectId) {
      selectedEffectId.current = undefined;
      return;
    }
    if (selectedEffectId.current === effectId) return;
    selectedEffectId.current = effectId;
    setReceiptName('');
    setReceiptSize(undefined);
    setIssue('');
    setNeedsReview(false);
    setResolutionKey(createClientIdempotencyKey('effect-resolution'));
    form.resetFields();
  }, [effectId, form]);

  const candidate = candidateQuery.data?.effectId === effectId ? candidateQuery.data : undefined;
  const reloadEvidence = async () => {
    const observation = await observationQuery.refetch();
    const result = await candidateQuery.refetch();
    if (
      !observation.error &&
      !result.error &&
      result.data?.effectId === effectId &&
      (observation.data?.effects ?? []).some(
        (effect) => effect.id === effectId && pendingEffect(effect)
      )
    ) {
      setIssue('');
      setNeedsReview(false);
      setResolutionKey(createClientIdempotencyKey('effect-resolution'));
    }
  };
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
      !unknownEffects.some((effect) => effect.id === effectId)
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
      if (drafts) drafts.navigate(() => onSettled(result.effect.effectKey));
      else onSettled(result.effect.effectKey);
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      setIssue(resolutionErrorMessage(error));
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) setNeedsReview(true);
    }
  };
  const busy = resolutionMutation.isPending || uploading || observationQuery.isLoading;
  const context = selected
    ? `${observationQuery.data?.execution.workflowId || '当前运行'} · ${operationName(observationQuery.data, selected)} · 第 ${selected.attemptNumber} 次尝试`
    : '请选择待核验操作';

  return (
    <Modal
      title="核验外部结果"
      overlaySize="standard"
      open={Boolean(executionId)}
      onCancel={() => {
        if (!resolutionMutation.isPending) onClose();
      }}
      onOk={() => void (needsReview ? reloadEvidence() : submit())}
      okText={needsReview ? '重新读取证据' : '提交核验结果'}
      cancelText="取消"
      okButtonProps={{
        disabled: needsReview
          ? false
          : !complete ||
            !unknownEffects.some((effect) => effect.id === effectId) ||
            !candidate ||
            !!candidateQuery.error ||
            !!observationQuery.error ||
            candidateQuery.isFetching ||
            candidateQuery.isLoading,
        loading: resolutionMutation.isPending || (needsReview && candidateQuery.isFetching)
      }}
      destroyOnHidden
    >
      <div className="execution-monitor-form">
        <p className="execution-monitor-meta">{context}</p>
        <Alert
          type={needsReview ? 'warning' : 'warning'}
          showIcon
          title={needsReview ? '证据已变化，尚未保存核验结果' : '核对外部系统中的实际记录'}
          description={
            needsReview
              ? '保留本次填写；重新读取后核对操作与回执，再提交。'
              : '提交仅保存本次核验记录，不重放写入或继续运行。'
          }
        />
        {issue && !needsReview && <Alert type="error" title={issue} />}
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
            <Form.Item
              label="待核验操作"
              required
              extra={unknownEffects.length > 1 ? '切换操作后重新填写结论、回执与依据。' : undefined}
            >
              <Select
                value={effectId}
                aria-label="待核验操作"
                placeholder="选择待核验操作"
                disabled={busy}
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
              <dl className="execution-monitor-facts">
                <dt>外部应用</dt>
                <dd>{candidate.providerRef}</dd>
                <dt>操作对象</dt>
                <dd>
                  {selected ? operationName(observationQuery.data, selected) : candidate.effectId}
                </dd>
              </dl>
            ) : null}
            {effectId ? (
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
                    placeholder="请选择核验结论"
                    options={[
                      { value: 'confirmed_applied', label: '已确认生效' },
                      { value: 'confirmed_not_applied', label: '已确认未生效' }
                    ]}
                  />
                </Form.Item>
                <Form.Item label="外部回执文件" required>
                  <div className="execution-monitor-receipt">
                    <span>{receiptName || '尚未上传回执'}</span>
                    {receiptName ? (
                      <span>{`已上传${receiptSize !== undefined ? ` · ${fileSize(receiptSize)}` : ''}`}</span>
                    ) : null}
                    <FilePicker
                      ref={fileRef}
                      showSelection={false}
                      aria-label="外部回执文件"
                      disabled={!candidate || uploading || resolutionMutation.isPending}
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        setUploading(true);
                        event.target.value = '';
                        try {
                          const uploaded = await uploadReceipt(file, tid);
                          if (!needsReview) setIssue('');
                          form.setFieldsValue({
                            receiptRef: `agent-attachment:${uploaded.id}`,
                            receiptDigest: uploaded.contentDigest
                          });
                          setReceiptName(uploaded.name);
                          setReceiptSize(uploaded.sizeBytes);
                        } catch (error) {
                          setIssue(error instanceof Error ? error.message : '回执上传失败，请重试');
                        } finally {
                          setUploading(false);
                        }
                      }}
                    />
                  </div>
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
                  <Input.TextArea rows={3} placeholder="填写核验渠道、时间和结论依据" />
                </Form.Item>
              </Form>
            ) : null}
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
  if (!receipt.data || !observation.data)
    return <ContentState busy title={interfaceCopy('读取中')} />;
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
          {
            key: 'outcome',
            label: '结论',
            children: resolution.outcome === 'confirmed_applied' ? '已确认生效' : '已确认未生效'
          },
          { key: 'actor', label: '核验人', children: resolution.resolvedByUserId || '未返回' },
          { key: 'time', label: '核验时间', children: formatFullDateTime(resolution.createdAt) },
          {
            key: 'receipt',
            label: '回执',
            children: file
              ? file.name + (file.sizeBytes !== undefined ? ' · ' + fileSize(file.sizeBytes) : '')
              : resolution.receiptRef
          },
          { key: 'reason', label: '依据', children: resolution.reason },
          {
            key: 'state',
            label: '执行状态',
            children: executionStateLabel(run.status)
          },
          {
            key: 'cancel',
            label: '取消状态',
            children: cancelFact(run.status, run.cancelRequestedAt)
          }
        ]}
      />
      <Link to={back}>返回运行详情</Link>
      <Descriptions
        title="运行记录"
        column={1}
        size="small"
        items={[{ key: 'id', label: '运行 ID', children: id }]}
      />
    </>
  );
}

function DetailHead({
  back,
  title,
  onRefresh,
  extra
}: {
  back: string;
  title: string;
  onRefresh: () => void;
  extra?: ReactNode;
}) {
  const { pathname } = useLocation();
  const [notice, setNotice] = useState('');
  return (
    <header className="execution-monitor-detail-head">
      <Link to={{ pathname, search: back }}>返回运行列表</Link>
      <h2>{title}</h2>
      {extra}
      <div className="execution-monitor-actions">
        <Button
          type="text"
          onClick={async () => {
            const copied = await copyTextToClipboard(window.location.href);
            setNotice(copied ? '已复制链接' : '无法复制链接');
          }}
        >
          复制链接
        </Button>
        <Button type="text" onClick={onRefresh}>
          刷新
        </Button>
        {notice ? <span>{notice}</span> : null}
      </div>
    </header>
  );
}

function EvidenceCard({
  tone,
  kind,
  title,
  status,
  meta,
  fields
}: {
  tone: string;
  kind: string;
  title: string;
  status?: string;
  meta?: string;
  fields: { label: string; value: string }[];
}) {
  return (
    <article className={`execution-monitor-card is-${tone}`}>
      <div className="execution-monitor-card-main">
        <span>{kind}</span>
        <strong>{title}</strong>
        {status ? <span>{status}</span> : null}
        {meta ? <span>{meta}</span> : null}
      </div>
      {fields.length > 0 ? (
        <dl>
          {fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}

function sessionFailureCopy(failureCode: string | null | undefined, pairs: SessionTracePair[]) {
  const models = pairs.filter((pair) => pair.kind === 'model');
  const kept = pairs.some((pair) => pair.kind === 'tool' || pair.kind === 'agent');
  if (failureCode && /timeout|timed_out/.test(failureCode) && models.length)
    return `模型请求 ${models.length} 的最后一次尝试超时${kept ? '；此前工具与子智能体结果已保留。' : '。'}`;
  const failure = failureCode ? workflowFailurePresentation(failureCode) : null;
  return failure?.guidance || '本次运行已失败。';
}

function SessionFailureDetail({
  id,
  back,
  siblings,
  sessionHref
}: {
  id: string;
  back: string;
  siblings: RunRow[];
  sessionHref: (row: Pick<RunRow, 'sessionId' | 'kind' | 'id'>) => string;
}) {
  const { tid } = useAdminRouteQuery();
  const runQuery = useQuery({
    queryKey: ['enterprise-session-run', tid, id],
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiGet<{ items: SessionMonitorRun[] }>('/api/v1/observability/sessions/run-history', {
        query: { tenantId: tid, runId: id },
        signal
      }),
    select: (page) => page.items.find((item) => item.id === id) ?? null
  });
  const run = runQuery.data;
  const eventsQuery = useQuery({
    queryKey: ['enterprise-session-events', tid, run?.sessionId],
    enabled: Boolean(run?.sessionId),
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiGet<{ title?: string; contentAccess?: boolean; events: MonitorEvent[] }>(
        `/api/v1/observability/sessions/${encodeURIComponent(run!.sessionId)}/events`,
        { query: { tenantId: tid }, signal }
      )
  });
  if (runQuery.error)
    return (
      <Alert
        type="error"
        title="运行记录读取失败"
        description={runQuery.error.message}
        action={<Button onClick={() => void runQuery.refetch()}>重试</Button>}
      />
    );
  if (runQuery.isLoading) return <ContentState busy title={interfaceCopy('读取中')} />;
  if (!run)
    return (
      <Alert
        type="warning"
        title="未找到这次运行"
        description="它不在当前企业的已加载运行中。"
        action={<Link to={back}>返回运行列表</Link>}
      />
    );
  const status = nativeStatuses[run.status] ?? run.status;
  const row: RunRow = {
    id: run.id,
    kind: 'session',
    title: run.title || run.id,
    status,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    revision: run.runtimeRevisionId,
    sessionId: run.sessionId,
    ownerName: run.ownerName,
    ownerEmail: run.ownerEmail,
    round: run.sessionRound,
    attention: run.awaitsAnswer || run.awaitsApproval || status === 'failed',
    awaitsApproval: run.awaitsApproval,
    awaitsAnswer: run.awaitsAnswer
  };
  const events = eventsQuery.data?.events ?? [];
  const trace = buildSessionTrace(events, {
    contentAccess: Boolean(eventsQuery.data?.contentAccess),
    runOrder: [run.id],
    runStatus: new Map([[run.id, run.status]])
  });
  const pairs = trace.runs.find((item) => item.key === run.id)?.pairs ?? [];
  const failure = run.failureCode ? workflowFailurePresentation(run.failureCode) : null;
  const started = dateParts(run.createdAt);
  const later = siblings
    .filter(
      (item) =>
        item.sessionId === run.sessionId &&
        item.id !== run.id &&
        Date.parse(item.createdAt) > Date.parse(run.createdAt) &&
        item.status === 'succeeded'
    )
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
  return (
    <div className="execution-monitor-form">
      <DetailHead
        back={back}
        title={row.title}
        onRefresh={() => {
          void runQuery.refetch();
          void eventsQuery.refetch();
        }}
      />
      <p className="execution-monitor-meta">
        {[
          versionLine(row),
          row.ownerName || row.ownerEmail || '发起人未返回',
          started ? `${started.stamp} 开始` : '开始时间未返回',
          `历时 ${formatElapsed(elapsedMs(row))}`
        ].join(' · ')}
      </p>
      <div className={`execution-monitor-banner${status === 'failed' ? '' : ' is-warning'}`}>
        <StateIcon tone={status === 'failed' ? 'error' : 'warning'} />
        <div>
          <strong>
            {status === 'failed' && failure
              ? `失败 · ${failure.title}`
              : cancelPending(row)
                ? '取消中 · 停止尚未确认'
                : listStatus(row)}
          </strong>
          <p>
            {status === 'failed'
              ? sessionFailureCopy(run.failureCode, pairs)
              : activityLines(row).reason}
          </p>
        </div>
        <Link state={{ monitorRunList: back.replace(/^\?/, '') }} to={sessionHref(row)}>
          查看会话过程
        </Link>
      </div>
      {later ? (
        <StatusNotice as="p" tone="error" className="execution-monitor-note">
          同一会话
          {later.round ? `第 ${later.round} 轮` : '后续一轮'}已成功。当前仍为
          {row.round ? `第 ${row.round} 轮` : '这一轮'}的失败记录。
        </StatusNotice>
      ) : null}
      <section className="execution-monitor-section">
        <h3>执行证据</h3>
        {eventsQuery.error ? (
          <Alert
            type="error"
            title="执行证据读取失败"
            description={eventsQuery.error.message}
            action={<Button onClick={() => void eventsQuery.refetch()}>重试</Button>}
          />
        ) : eventsQuery.isLoading ? (
          <ContentState busy title={interfaceCopy('读取中')} />
        ) : pairs.length ? (
          pairs.map((pair) => (
            <EvidenceCard
              key={pair.key}
              tone={cardTone(pair.status ?? '')}
              kind={pairKinds[pair.kind]}
              title={pair.title}
              status={pair.status}
              meta={pair.at}
              fields={pair.fields}
            />
          ))
        ) : (
          <Empty description="暂无本轮执行证据" />
        )}
      </section>
      <section className="execution-monitor-section">
        <h3>运行记录</h3>
        <dl className="execution-monitor-facts">
          <dt>运行 ID</dt>
          <dd>{run.id}</dd>
          <dt>取消状态</dt>
          <dd>{cancelFact(status)}</dd>
        </dl>
      </section>
    </div>
  );
}

function WorkflowFailureDetail({
  id,
  back,
  onVerify,
  receiptLink,
  sessionHref
}: {
  id: string;
  back: string;
  onVerify: (id: string) => void;
  receiptLink: (effectId: string) => string;
  sessionHref: (row: Pick<RunRow, 'sessionId' | 'kind' | 'id'>) => string;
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
  if (!observation.data) return <ContentState busy title={interfaceCopy('读取中')} />;
  const { execution, effects = [] } = observation.data;
  const activity = presentWorkflowActivity(observation.data);
  const pending = effects.filter(pendingEffect);
  const external =
    pending.length > 0 ||
    execution.failureCode === 'effect_outcome_unknown' ||
    execution.failureCode === 'workflow_effect_outcome_unknown';
  const failure = execution.failureCode ? workflowFailurePresentation(execution.failureCode) : null;
  const row: RunRow = {
    id: execution.id,
    kind: 'workflow',
    title: execution.workflowId || execution.id,
    status: execution.status,
    createdAt: execution.createdAt,
    updatedAt: execution.updatedAt,
    revision: execution.runtimeRevisionId,
    sessionId: execution.sessionId,
    cancelRequestedAt: execution.cancelRequestedAt,
    attention: Boolean(
      execution.attention?.approvals || execution.attention?.questions || pending.length
    ),
    workflow: execution
  };
  const started = dateParts(execution.createdAt);
  const effectByNode = new Map(effects.map((effect) => [effect.nodeRunId, effect]));
  const usedEffects = new Set<string>();
  const canContinue = Boolean(
    execution.runtimeAuthority === 'debug' &&
    execution.attention?.actionable &&
    execution.workflowId &&
    execution.status === 'running'
  );
  return (
    <div className="execution-monitor-form">
      <DetailHead
        back={back}
        title={row.title}
        onRefresh={() => void observation.refetch()}
        extra={
          execution.sessionId ? (
            <Link
              state={{ monitorRunList: back.replace(/^\?/, '') }}
              to={sessionHref({ ...row, kind: 'workflow' })}
            >
              查看会话过程
            </Link>
          ) : canContinue ? (
            <Link
              to={
                '/market/workflow?' +
                new URLSearchParams({ id: execution.workflowId!, execution: execution.id })
              }
            >
              继续调试
            </Link>
          ) : null
        }
      />
      <p className="execution-monitor-meta">
        {[
          versionLine(row),
          sourceLines(row)[0],
          started ? `${started.stamp} 开始` : '开始时间未返回',
          `历时 ${formatElapsed(elapsedMs(row))}`
        ].join(' · ')}
      </p>
      <div
        className={`execution-monitor-banner${external || cancelPending(row) ? ' is-warning' : ''}`}
      >
        <StateIcon tone={external || cancelPending(row) ? 'warning' : 'error'} />
        <div>
          <strong>
            {external
              ? '失败 · 外部结果待核验'
              : failure && execution.status === 'failed'
                ? `失败 · ${failure.title}`
                : cancelPending(row)
                  ? '取消中 · 停止尚未确认'
                  : `${executionStateLabel(execution.status)}${failure ? ` · ${failure.title}` : ''}`}
          </strong>
          <p>
            {external
              ? '执行已停止，但写入是否生效尚未确认。请先核对外部记录，避免重复写入。'
              : cancelPending(row)
                ? '已发送取消请求，停止尚未确认。'
                : failure?.guidance || activityLines(row).reason}
          </p>
        </div>
        {pending.length > 0 ? (
          <Button type="text" onClick={() => onVerify(id)}>
            核验结果
          </Button>
        ) : null}
      </div>
      {external ? (
        <dl className="execution-monitor-facts">
          <dt>执行版本</dt>
          <dd>{versionLine(row)}</dd>
          <dt>失败原因</dt>
          <dd>{execution.failureCode || '未返回'}</dd>
        </dl>
      ) : null}
      <section className="execution-monitor-section">
        <h3>执行证据</h3>
        {activity.nodeRows.length || effects.length ? (
          <>
            {activity.nodeRows.map((node) => {
              const effect = effectByNode.get(node.id);
              if (effect) usedEffects.add(effect.id);
              const unknown = effect ? pendingEffect(effect) : false;
              const notStarted = ['pending', 'not_run', 'skipped', 'unrecorded'].includes(
                node.status
              );
              const fields = [
                ...(effect?.attestation
                  ? [
                      { label: '核验结论', value: effectLabel(effect) },
                      { label: '依据', value: effect.attestation.reason }
                    ]
                  : []),
                ...(unknown
                  ? [
                      {
                        label: '已观察事实',
                        value: '请求已发出，尚未收到可确认的外部回执。'
                      },
                      { label: '写入内容', value: '未返回写入内容' },
                      {
                        label: '核验边界',
                        value: '保存核验结果只更新证据，不自动重放写入或继续运行。'
                      }
                    ]
                  : []),
                ...(notStarted
                  ? [
                      { label: '运行结果', value: '本次运行已停止，未继续执行。' },
                      ...(external
                        ? [
                            {
                              label: '核验边界',
                              value: '保存核验结果只更新证据，不自动重放写入或继续运行。'
                            }
                          ]
                        : [])
                    ]
                  : []),
                ...(node.failureCode && !unknown
                  ? [{ label: '失败', value: workflowFailurePresentation(node.failureCode).title }]
                  : [])
              ];
              return (
                <EvidenceCard
                  key={node.id}
                  tone={cardTone(unknown ? 'unknown' : node.status)}
                  kind={node.kindTitle}
                  title={node.title}
                  status={unknown ? '结果不确定' : node.statusLabel}
                  meta={[
                    node.attemptNumber ? `第 ${node.attemptNumber} 次尝试` : '',
                    node.latencyLabel ?? ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  fields={fields}
                />
              );
            })}
            {effects
              .filter((effect) => !usedEffects.has(effect.id))
              .map((effect) => (
                <EvidenceCard
                  key={effect.id}
                  tone={cardTone(pendingEffect(effect) ? 'unknown' : effect.status)}
                  kind="外部操作"
                  title={operationName(observation.data, effect)}
                  status={effectLabel(effect)}
                  meta={`第 ${effect.attemptNumber} 次尝试`}
                  fields={[
                    ...(pendingEffect(effect)
                      ? [{ label: '已观察事实', value: '请求已发出，尚未收到可确认的外部回执。' }]
                      : effect.failureCode
                        ? [
                            {
                              label: '已观察事实',
                              value: workflowFailurePresentation(effect.failureCode).title
                            }
                          ]
                        : []),
                    ...(effect.attestation
                      ? [
                          { label: '依据', value: effect.attestation.reason },
                          {
                            label: '记录',
                            value: `${effect.attestation.decidedBy} · ${formatFullDateTime(effect.attestation.decidedAt)}`
                          }
                        ]
                      : []),
                    {
                      label: '核验边界',
                      value: '保存核验结果只更新证据，不自动重放写入或继续运行。'
                    },
                    ...(effect.attestation ? [{ label: '回执', value: '查看核验记录' }] : [])
                  ]}
                />
              ))}
            {effects.some((effect) => effect.attestation) ? (
              <div className="execution-monitor-actions">
                {effects
                  .filter((effect) => effect.attestation)
                  .map((effect) => (
                    <Link key={effect.id} to={receiptLink(effect.id)}>
                      查看核验记录
                    </Link>
                  ))}
              </div>
            ) : null}
          </>
        ) : (
          <Empty description="暂无执行证据" />
        )}
      </section>
      <section className="execution-monitor-section">
        <h3>运行记录</h3>
        <dl className="execution-monitor-facts">
          <dt>运行 ID</dt>
          <dd>{execution.id}</dd>
          <dt>执行状态</dt>
          <dd>{executionStateLabel(execution.status)}</dd>
          <dt>取消状态</dt>
          <dd>{cancelFact(execution.status, execution.cancelRequestedAt)}</dd>
        </dl>
      </section>
    </div>
  );
}

export default function AgentObservabilityPage() {
  const { tid } = useAdminRouteQuery();
  const compact = Grid.useBreakpoint().lg === false;
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'attention' ? 'attention' : 'all';
  const search = params.get('q') ?? '';
  const executionId = params.get('execution');
  const runId = params.get('run');
  const statusFilter = params.get('status') ?? '';
  const sourceFilter = params.get('source') ?? '';
  const period = params.get('period') || '';
  const cutoff =
    period === '24h' ? Date.now() - 86400000 : period === '7d' ? Date.now() - 7 * 86400000 : 0;
  const [paused, setPaused] = useState(false);
  const [draft, setDraft] = useState({
    q: search,
    status: statusFilter,
    source: sourceFilter,
    period
  });
  const workflow = useManagedWorkflowPages(!paused && !executionId && !runId);
  const native = useSessionMonitorRuns(tid, !paused && !executionId && !runId);
  const [resolutionExecutionId, setResolutionExecutionId] = useState<string>();
  useEffect(() => {
    setDraft({ q: search, status: statusFilter, source: sourceFilter, period });
  }, [period, search, sourceFilter, statusFilter]);
  const workflowRows: RunRow[] = (
    workflow.error instanceof ApiError && [401, 403].includes(workflow.error.status)
      ? []
      : workflow.items
  )
    .filter((item) => !tid || item.tenantId === tid)
    .map((item) => ({
      id: item.id,
      kind: 'workflow' as const,
      title: item.workflowId || item.id,
      status: item.status,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      revision: item.runtimeRevisionId,
      sessionId: item.sessionId,
      cancelRequestedAt: item.cancelRequestedAt,
      reason: item.pendingAttestations
        ? '外部结果待核验'
        : item.attention?.questions
          ? '等待回答'
          : item.attention?.approvals
            ? '等待审批'
            : item.failureCode
              ? workflowFailurePresentation(item.failureCode).title
              : undefined,
      attention:
        Boolean(item.pendingAttestations) ||
        item.status === 'failed' ||
        item.status === 'dead_letter' ||
        Boolean(item.attention?.approvals || item.attention?.questions),
      workflow: item
    }));
  const sessionRows: RunRow[] = (
    native.error instanceof ApiError && [401, 403].includes(native.error.status) ? [] : native.items
  ).map((item) => {
    const status = nativeStatuses[item.status] ?? item.status;
    return {
      id: item.id,
      kind: 'session' as const,
      title: item.title || item.id,
      status,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      revision: item.runtimeRevisionId,
      sessionId: item.sessionId,
      ownerName: item.ownerName,
      ownerEmail: item.ownerEmail,
      round: item.sessionRound,
      attention: item.awaitsAnswer || item.awaitsApproval || status === 'failed',
      awaitsApproval: item.awaitsApproval,
      awaitsAnswer: item.awaitsAnswer
    };
  });
  const rows = [...workflowRows, ...sessionRows]
    .filter(
      (row) =>
        (view === 'all' || row.attention) &&
        (!statusFilter || row.status === statusFilter) &&
        (!sourceFilter || row.kind === sourceFilter) &&
        (!cutoff || Date.parse(row.createdAt) >= cutoff) &&
        [row.id, row.title, row.sessionId, row.revision, row.ownerName, row.ownerEmail].some(
          (value) => value?.toLowerCase().includes(search.trim().toLowerCase())
        )
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value && value !== 'all') next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: key === 'q' });
  };
  const applyDraft = () => {
    const next = new URLSearchParams(params);
    const write = (key: string, value: string) => {
      if (value.trim()) next.set(key, value.trim());
      else next.delete(key);
    };
    write('q', draft.q);
    write('status', draft.status);
    write('source', draft.source);
    write('period', draft.period);
    setParams(next);
  };
  const listSearch = () => {
    const next = new URLSearchParams(params);
    next.delete('execution');
    next.delete('run');
    next.delete('receipt');
    return next.toString();
  };
  const sessionHref = (row: Pick<RunRow, 'sessionId' | 'kind' | 'id'>) =>
    rebaseAdminHref(
      '/tenant/session-monitor?' +
        new URLSearchParams({
          tid,
          session: row.sessionId!,
          ...(row.kind === 'session' ? { run: row.id } : {})
        }),
      pathname
    );
  const openSearch = (row: RunRow) => {
    const next = new URLSearchParams(params);
    next.delete('receipt');
    if (row.kind === 'workflow') {
      next.set('execution', row.id);
      next.delete('run');
    } else {
      next.set('run', row.id);
      next.delete('execution');
    }
    return next.toString();
  };
  const receiptSearch = (effectId: string) => {
    const next = new URLSearchParams(params);
    next.delete('run');
    if (executionId) next.set('execution', executionId);
    next.set('receipt', effectId);
    return next.toString();
  };
  const refreshedAt = Math.max(workflow.dataUpdatedAt ?? 0, native.dataUpdatedAt ?? 0);
  const modal = resolutionExecutionId && (
    <UnknownEffectResolutionModal
      key={tid + resolutionExecutionId}
      executionId={resolutionExecutionId}
      onClose={() => setResolutionExecutionId(undefined)}
      onSettled={(effectId) => {
        const next = new URLSearchParams(listSearch());
        next.set('execution', resolutionExecutionId);
        next.set('receipt', effectId);
        setParams(next);
        setResolutionExecutionId(undefined);
        void workflow.refetch();
      }}
    />
  );
  const detail = executionId ? (
    params.get('receipt') ? (
      <SavedAttestation
        key={tid + executionId + params.get('receipt')}
        id={executionId}
        effectId={params.get('receipt')!}
        back={'?' + listSearch() + (listSearch() ? '&' : '') + 'execution=' + executionId}
      />
    ) : (
      <WorkflowFailureDetail
        id={executionId}
        back={'?' + listSearch()}
        onVerify={setResolutionExecutionId}
        receiptLink={(effectId) => '?' + receiptSearch(effectId)}
        sessionHref={sessionHref}
      />
    )
  ) : runId ? (
    <SessionFailureDetail
      id={runId}
      back={'?' + listSearch()}
      siblings={sessionRows}
      sessionHref={sessionHref}
    />
  ) : null;
  if (detail)
    return (
      <ProPageContainer surface="admin">
        <section className="execution-monitor-form">
          {detail}
          {modal}
        </section>
      </ProPageContainer>
    );
  const rowTitle = (row: RunRow) => (
    <Link to={{ pathname, search: openSearch(row) }}>{row.title}</Link>
  );
  return (
    <ProPageContainer surface="admin">
      <section className="execution-monitor-form">
        <div className="execution-monitor-heading">
          <h2>运行记录</h2>
          <div className="execution-monitor-actions">
            {refreshedAt > 0 ? (
              <span>
                更新于 {new Date(refreshedAt).toLocaleTimeString('zh-CN', { hour12: false })} ·{' '}
                {zoneLabel()}
              </span>
            ) : null}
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
          </div>
        </div>
        <InlineTabs
          activeKey={view}
          onChange={(value) => update('view', value)}
          items={[
            { key: 'all', label: '全部运行' },
            { key: 'attention', label: '需要处理' }
          ]}
        />
        <div className="execution-monitor-filters">
          <label>
            运行 / 会话
            <Input
              allowClear
              aria-label="运行或会话"
              placeholder="名称或运行、会话 ID"
              value={draft.q}
              onChange={(event) => setDraft({ ...draft, q: event.target.value })}
              onPressEnter={applyDraft}
            />
          </label>
          <label>
            类型
            <Select
              aria-label="类型"
              value={draft.source}
              onChange={(value) => setDraft({ ...draft, source: value })}
              options={[
                { value: '', label: '全部' },
                { value: 'session', label: '会话' },
                { value: 'workflow', label: '工作流' }
              ]}
            />
          </label>
          <label>
            状态
            <Select
              aria-label="状态"
              value={draft.status}
              onChange={(value) => setDraft({ ...draft, status: value })}
              options={[
                { value: '', label: '全部' },
                { value: 'queued', label: '排队中' },
                { value: 'running', label: '运行中' },
                { value: 'cancelling', label: '取消中' },
                { value: 'cancelled', label: '已取消' },
                { value: 'succeeded', label: '成功' },
                { value: 'failed', label: '失败' },
                { value: 'dead_letter', label: '需要人工处理' }
              ]}
            />
          </label>
          <label>
            时间
            <Select
              aria-label="时间"
              value={draft.period}
              onChange={(value) => setDraft({ ...draft, period: value })}
              options={[
                { value: '', label: '全部' },
                { value: '24h', label: '最近 24 小时' },
                { value: '7d', label: '最近 7 天' }
              ]}
            />
          </label>
          <Button type="primary" onClick={applyDraft}>
            查询
          </Button>
        </div>
        <div className="execution-monitor-count">
          <span>已加载 {rows.length} 条</span>
          <span>{paused ? '已暂停刷新' : '5 秒刷新'}</span>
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
          rowKey={(row) => row.kind + ':' + row.id}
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
                    render: (_, row) => {
                      const activity = activityLines(row);
                      const started = dateParts(row.createdAt);
                      return (
                        <div className="execution-monitor-record">
                          <div>
                            {rowTitle(row)} · {versionLine(row)}
                          </div>
                          <span>
                            {listStatus(row)} · {activity.node} · {activity.reason}
                          </span>
                          <span>
                            {sourceLines(row).join(' · ')} · 历时 {formatElapsed(elapsedMs(row))}{' '}
                            {phaseNote(row)}
                          </span>
                          <span>
                            {started ? started.stamp : '开始时间未返回'} · {timeNote(row)}
                          </span>
                        </div>
                      );
                    }
                  }
                ]
              : [
                  {
                    title: '运行 / 版本',
                    render: (_, row) => (
                      <div className="execution-monitor-cell">
                        {rowTitle(row)}
                        <span className="execution-monitor-sub">{versionLine(row)}</span>
                      </div>
                    )
                  },
                  { title: '状态', render: (_, row) => listStatus(row) },
                  {
                    title: '当前节点 / 原因',
                    render: (_, row) => {
                      const activity = activityLines(row);
                      return (
                        <div className="execution-monitor-cell">
                          <span>{activity.node}</span>
                          <span className="execution-monitor-sub">{activity.reason}</span>
                        </div>
                      );
                    }
                  },
                  {
                    title: '发起来源',
                    render: (_, row) => (
                      <div className="execution-monitor-cell">
                        {sourceLines(row).map((line) => (
                          <span key={line}>{line}</span>
                        ))}
                      </div>
                    )
                  },
                  {
                    title: '开始 / 最近更新',
                    render: (_, row) => {
                      const started = dateParts(row.createdAt);
                      return (
                        <div className="execution-monitor-cell">
                          <time>{started ? started.stamp : '未返回'}</time>
                          <span className="execution-monitor-sub">{timeNote(row)}</span>
                        </div>
                      );
                    }
                  },
                  {
                    title: '历时',
                    render: (_, row) => (
                      <div className="execution-monitor-cell">
                        <span>{formatElapsed(elapsedMs(row))}</span>
                        <span className="execution-monitor-sub">{phaseNote(row)}</span>
                      </div>
                    )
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
        {!workflow.isLoading &&
        !native.isLoading &&
        rows.length > 0 &&
        rows.length <= 20 &&
        !native.hasNextPage &&
        !workflow.hasNextPage ? (
          <p className="execution-monitor-note">
            {view === 'attention'
              ? '已显示当前查询中需要处理的全部记录'
              : '已显示当前查询的全部记录'}
          </p>
        ) : null}
        {modal}
      </section>
    </ProPageContainer>
  );
}
