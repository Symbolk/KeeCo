import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Space, Tag, Typography } from '@keeco/components/basic';
import type {
  WorkflowNodeOverlayMetrics,
  WorkflowNodeRunView,
  WorkflowObservationLinkage
} from '@keeco/shared/api';
import {
  buildWorkflowNodeRunDisplayLabels,
  formatWorkflowNodeLatency,
  workflowFailurePresentation,
  workflowObservationLinkageLabel,
  workflowNodeRuntimePresentation
} from '@keeco/plugins/builtin/authoring/client/agentWorkflow/model/workflowExecutionPresentation';

const { Text } = Typography;

export interface ExecutionGraphOverlayProps {
  nodeRuns: WorkflowNodeRunView[];
  overlay?: WorkflowNodeOverlayMetrics[];
  linkages?: WorkflowObservationLinkage[];
  selectedPathIds?: string[];
  waitingNodeRunIds?: string[];
  humanTaskNodeRunIds?: string[];
  retryNodeRunIds?: string[];
  compensatingNodeRunIds?: string[];
}

export function ExecutionGraphOverlay({
  nodeRuns,
  overlay = [],
  linkages = [],
  selectedPathIds = [],
  waitingNodeRunIds = [],
  humanTaskNodeRunIds = [],
  retryNodeRunIds = [],
  compensatingNodeRunIds = []
}: ExecutionGraphOverlayProps) {
  const selected = new Set(selectedPathIds);
  const overlayById = new Map(overlay.map((item) => [item.nodeRunId, item]));
  const nodeLabels = buildWorkflowNodeRunDisplayLabels(nodeRuns);

  return (
    <div style={{ display: 'grid', gap: 16, minWidth: 0, width: '100%' }}>
      <div role="list" aria-label="执行图节点状态" style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        {nodeRuns.length === 0 ? (
          <Text type="secondary">暂无节点运行记录</Text>
        ) : (
          nodeRuns.map((run) => {
            const metrics = overlayById.get(run.id);
            const runtimeStatus = workflowNodeRuntimePresentation(run.status);
            const onPath = selected.size === 0 || selected.has(run.pathId);
            const waiting = waitingNodeRunIds.includes(run.id) || Boolean(metrics?.waiting);
            const human = humanTaskNodeRunIds.includes(run.id) || Boolean(metrics?.humanReview);
            const retried =
              retryNodeRunIds.includes(run.id) ||
              Boolean(metrics?.retrying) ||
              run.attemptNumber > 1;
            const compensating =
              compensatingNodeRunIds.includes(run.id) ||
              Boolean(metrics?.compensating) ||
              run.status === 'compensating';
            const compensated = Boolean(metrics?.compensated) || run.status === 'compensated';
            const iteration = metrics?.iteration ?? run.iteration;
            const parentIteration = metrics?.parentIteration ?? run.parentIteration;
            const tokenUsage = tokenUsageLabel(metrics);
            const costUsage = costUsageLabel(metrics);
            const resourceUsage = resourceUsageLabel(metrics);
            const hasUsageEvidence = Boolean(tokenUsage || costUsage || resourceUsage);
            const failure = run.failureCode ? workflowFailurePresentation(run.failureCode) : null;
            return (
              <div
                key={run.id}
                role="listitem"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                  opacity: onPath ? 1 : 0.45,
                  minWidth: 0
                }}
              >
                <Tag color={runtimeStatus.color}>{runtimeStatus.label}</Tag>
                <Text strong ellipsis title={`节点标识：${run.nodeId}`}>
                  {nodeLabels.byRunId.get(run.id) ?? '工作流步骤'}
                </Text>
                {typeof iteration === 'number' ? (
                  <Tag>
                    第 {iteration + 1} 轮
                    {typeof parentIteration === 'number'
                      ? ` · 父级第 ${parentIteration + 1} 轮`
                      : ''}
                  </Tag>
                ) : null}
                {human ? (
                  <Tag color="purple">人工审批</Tag>
                ) : waiting ? (
                  <Tag color="warning">外部等待</Tag>
                ) : null}
                {retried ? <Tag>第 {run.attemptNumber} 次尝试</Tag> : null}
                {compensating && run.status !== 'compensating' ? (
                  <Tag color="warning">补偿中</Tag>
                ) : null}
                {compensated && run.status !== 'compensated' ? (
                  <Tag color="success">已补偿</Tag>
                ) : null}
                {typeof metrics?.latencyMillis === 'number' ? (
                  <Tag>耗时 {formatWorkflowNodeLatency(metrics.latencyMillis)}</Tag>
                ) : null}
                {tokenUsage ? <Tag>{tokenUsage}</Tag> : null}
                {costUsage ? <Tag>{costUsage}</Tag> : null}
                {resourceUsage ? <Tag>{resourceUsage}</Tag> : null}
                {metrics && !hasUsageEvidence ? (
                  <Tag title={usageUnavailableReason(metrics.unavailableReason)}>
                    用量数据暂未接入
                  </Tag>
                ) : null}
                {failure ? (
                  <Tag
                    color="error"
                    title={`${failure.guidance}（失败码：${run.failureCode ?? ''}${
                      run.childFailureCode ? `；子工作流失败码：${run.childFailureCode}` : ''
                    }）`}
                  >
                    {run.childFailureCode && run.failureCode === 'child_workflow_failed'
                      ? `${failure.title}：${run.childFailureCode}`
                      : failure.title}
                  </Tag>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {linkages.length > 0 ? (
        <div aria-label="执行关联证据" style={{ minWidth: 0 }}>
          <Text strong>关联证据</Text>
          <Space wrap size={[8, 8]} style={{ marginTop: 8, width: '100%' }}>
            {linkages.map((link) => {
              const available = link.status === 'available';
              const label = workflowObservationLinkageLabel(link.kind);
              return (
                <Tag
                  key={`${link.kind}-${link.refId ?? link.reason ?? 'na'}`}
                  color={available ? 'processing' : 'default'}
                  title={
                    available
                      ? `${label}：${link.refId ?? '已关联'}`
                      : linkageUnavailableReason(link.reason)
                  }
                >
                  {available
                    ? `${label} · ${link.refId ? shortRef(link.refId) : '已关联'}`
                    : `暂无${label}`}
                </Tag>
              );
            })}
          </Space>
        </div>
      ) : null}
    </div>
  );
}

function shortRef(value: string): string {
  if (value.length <= 18) return value;
  return `${value.slice(0, 10)}…${value.slice(-6)}`;
}

function tokenUsageLabel(metrics: WorkflowNodeOverlayMetrics | undefined): string | null {
  if (!metrics) return null;
  const prompt = finiteNonNegative(metrics.promptTokens);
  const completion = finiteNonNegative(metrics.completionTokens);
  if (prompt !== null || completion !== null) {
    return `Token · 输入 ${formatCount(prompt)} · 输出 ${formatCount(completion)}`;
  }
  return metrics.tokenStatus === 'available' ? 'Token 已采集' : null;
}

function costUsageLabel(metrics: WorkflowNodeOverlayMetrics | undefined): string | null {
  if (!metrics) return null;
  const cost = finiteNonNegative(metrics.costMinorUnits);
  if (cost !== null) return `成本 · ${cost.toLocaleString(interfaceLocale())} 个最小计费单位`;
  return metrics.costStatus === 'available' ? '成本已采集' : null;
}

function resourceUsageLabel(metrics: WorkflowNodeOverlayMetrics | undefined): string | null {
  if (!metrics) return null;
  const cpu = finiteNonNegative(metrics.cpuUnits);
  const memory = finiteNonNegative(metrics.memoryMB);
  if (cpu !== null || memory !== null) {
    const values = [
      cpu !== null ? `CPU ${cpu.toLocaleString(interfaceLocale())}` : null,
      memory !== null ? `内存 ${memory.toLocaleString(interfaceLocale())} MB` : null
    ].filter(Boolean);
    return `资源 · ${values.join(' · ')}`;
  }
  return metrics.resourceStatus === 'available' ? '资源用量已采集' : null;
}

function finiteNonNegative(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function formatCount(value: number | null): string {
  return value === null ? '—' : value.toLocaleString(interfaceLocale());
}

function usageUnavailableReason(reason: string | undefined): string {
  if (!reason) return '当前运行环境尚未接入节点级用量统计。';
  return '当前运行环境尚未接入节点级 Token、成本或资源统计。';
}

function linkageUnavailableReason(reason: string | undefined): string {
  const normalized = reason?.toLocaleLowerCase() ?? '';
  if (normalized.includes('debug runtime revision has no release')) {
    return '试运行版本尚未发布，因此没有发布记录。';
  }
  if (normalized.includes('no sandbox bound')) {
    return '本次执行未使用独立运行环境。';
  }
  if (normalized.includes('no checkpoint sealed')) {
    return '本次执行尚未生成恢复点。';
  }
  if (normalized.includes('query failed') || normalized.includes('resolve failed')) {
    return '证据查询暂时失败，请稍后重试。';
  }
  if (
    normalized.includes('unbound') ||
    normalized.includes('cannot correlate') ||
    normalized.includes('no provider call evidence')
  ) {
    return '当前环境尚未接入或本次执行暂无可关联的证据。';
  }
  return '本次执行暂无可用证据。';
}
