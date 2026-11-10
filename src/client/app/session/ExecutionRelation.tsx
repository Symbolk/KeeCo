import { Brain, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { decodeCallValue, hasPendingApproval, presentCall, record } from './callPresentation';
import { TurnTokenUsage, turnRuntimeInfo } from './LiveActivity';
import { failureText } from './executionFailure';
import { durationLabel } from './timelinePresentation';
import type { SessionItemView } from './types';
import './ExecutionRelation.css';

export function ModelEvidence({
  item,
  items
}: {
  item: SessionItemView;
  items: readonly SessionItemView[];
}) {
  const p = record(item.payload)!;
  const info = turnRuntimeInfo([item], [String(p.runId)]);
  const issued = items.filter((candidate) => {
    const child = record(candidate.payload);
    return (
      candidate.kind === 'call' &&
      typeof p.callId === 'string' &&
      child &&
      child.runId === p.runId &&
      child.sourceModelCallId === p.callId
    );
  });
  const call = presentCall(p);
  const error = typeof call.error === 'string' ? call.error : record(call.error)?.message;
  const elapsed = durationLabel(Date.parse(String(p.timelineAt)), Date.parse(String(p.settledAt)));
  const siblings = items.filter(
    (row) =>
      row.kind === 'call' &&
      record(row.payload)?.runId === p.runId &&
      presentCall(row.payload).category === 'model'
  );
  const position = siblings.findIndex((row) => row.itemId === item.itemId);
  return (
    <Disclosure className="sess-model-evidence">
      <Disclosure.Summary>
        <Brain size={16} aria-hidden />
        <strong>
          {interfaceCopy(item.parentItemId ? '子任务模型' : '主模型')}{' '}
          {position < 0 ? '' : position + 1}
        </strong>
        <span>{call.statusLabel}</span>
        <span className="sess-model-metadata">
          {info.modelName} {elapsed}{' '}
          <TurnTokenUsage inputTokens={info.inputTokens} outputTokens={info.outputTokens} />
        </span>
      </Disclosure.Summary>
      <div className="sess-relation-facts">
        {typeof p.timelineAt === 'string' && Number.isFinite(Date.parse(p.timelineAt)) && (
          <time dateTime={p.timelineAt}>{new Date(p.timelineAt).toLocaleTimeString()}</time>
        )}
        {call.status === 'failed' && (
          <span>
            {failureText({ failure: typeof error === 'string' ? { message: error } : null })}
          </span>
        )}
        {!issued.length && <span>{interfaceCopy('未记录关联工具')}</span>}
        {issued.map((child) => (
          <span key={child.itemId}>
            {interfaceCopy('发起工具：{{v0}}', { v0: presentCall(child.payload).label })}
          </span>
        ))}
      </div>
    </Disclosure>
  );
}

export function ExecutionUsage({ items }: { items: readonly SessionItemView[] }) {
  const groups = new Map<string, SessionItemView[]>();
  const names = new Map<string, string>();
  for (const item of items) {
    const payload = record(item.payload);
    if (typeof payload?.childRunId === 'string' && typeof payload.title === 'string')
      names.set(payload.childRunId, payload.title);
    if (
      item.kind !== 'call' ||
      typeof payload?.runId !== 'string' ||
      presentCall(payload).category !== 'model'
    )
      continue;
    const group = groups.get(payload.runId) ?? [];
    group.push(item);
    groups.set(payload.runId, group);
  }
  const usage = turnRuntimeInfo(items, [...groups.keys()]);
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return null;
  return (
    <Disclosure className="sess-execution-usage">
      <Disclosure.Summary>
        {interfaceCopy('已返回用量')}{' '}
        <TurnTokenUsage inputTokens={usage.inputTokens} outputTokens={usage.outputTokens} />
      </Disclosure.Summary>
      {[...groups].map(([id, calls]) => {
        const info = turnRuntimeInfo(calls, [id]);
        return (
          <div className="sess-relation-facts" key={id}>
            <span>{names.get(id) ?? interfaceCopy('主智能体')}</span>
            <span>{interfaceCopy('{{v0}} 次模型调用', { v0: calls.length })}</span>
            <TurnTokenUsage inputTokens={info.inputTokens} outputTokens={info.outputTokens} />
          </div>
        );
      })}
    </Disclosure>
  );
}

const branchLabels: Record<string, string> = {
  pending: '等待调度',
  dispatched: '已派发',
  waiting_question: '待你答复',
  awaiting_resolution: '等待处理',
  settled: '已返回',
  succeeded: '已返回',
  failed: '失败',
  canceled: '已停止'
};

export function BranchEvidence({
  item,
  children,
  calls
}: {
  item: SessionItemView;
  children: ReactNode;
  calls: readonly SessionItemView[];
}) {
  const p = record(item.payload)!;
  const state = String(p.delegationState ?? p.status);
  const status = p.resultValid === false ? '结果校验未通过' : (branchLabels[state] ?? '状态待确认');
  const failed = calls.filter(
    (child) => child.kind === 'call' && presentCall(child.payload).status === 'failed'
  );
  const pendingApproval = calls.some((child) => hasPendingApproval(child.payload));
  const detail = record(decodeCallValue(p.detail));
  const result = decodeCallValue(detail?.result);
  const resultSummary = typeof result === 'string' ? result : record(result)?.summary;
  const failure = record(p.failure);
  const spent =
    typeof p.childRunId === 'string' ? turnRuntimeInfo(calls, [p.childRunId]) : undefined;
  return (
    <Disclosure className="sess-branch-evidence">
      <Disclosure.Summary>
        <Users size={16} aria-hidden />
        <strong>{typeof p.title === 'string' ? p.title : interfaceCopy('子任务')}</strong>
        <span>{interfaceCopy(status)}</span>
        {spent?.modelName && (
          <span className="sess-model-metadata">
            {spent.modelName}{' '}
            <TurnTokenUsage inputTokens={spent.inputTokens} outputTokens={spent.outputTokens} />
          </span>
        )}
        {pendingApproval && <span>{interfaceCopy('待批准')}</span>}
        {failed.map((child) => (
          <span className="sess-branch-failure" key={child.itemId}>
            {presentCall(child.payload).label} · {interfaceCopy('失败')}
          </span>
        ))}
      </Disclosure.Summary>
      {state === 'failed' && failure && (
        <p className="sess-relation-facts">
          {failure.code === 'result_schema_invalid'
            ? interfaceCopy('结果校验未通过')
            : interfaceCopy('子任务执行失败')}
        </p>
      )}
      {typeof resultSummary === 'string' && state === 'settled' && p.resultValid !== false && (
        <p className="sess-relation-facts">{resultSummary.slice(0, 300)}</p>
      )}
      {children}
    </Disclosure>
  );
}
