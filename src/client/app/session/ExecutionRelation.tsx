import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { decodeCallValue, hasPendingApproval, presentCall, record } from './callPresentation';
import type { SessionItemView } from './types';
import './ExecutionRelation.css';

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
  return (
    <Disclosure className="sess-branch-evidence">
      <Disclosure.Summary>
        <Users size={16} aria-hidden />
        <strong>{typeof p.title === 'string' ? p.title : interfaceCopy('子任务')}</strong>
        <span>{interfaceCopy(status)}</span>
        {pendingApproval && <span>{interfaceCopy('待批准')}</span>}
        {failed.map((child) => (
          <StatusNotice as="span" tone="error" className="sess-branch-failure" key={child.itemId}>
            {presentCall(child.payload).label} · {interfaceCopy('失败')}
          </StatusNotice>
        ))}
      </Disclosure.Summary>
      {state === 'failed' && failure && (
        <StatusNotice
          as="p"
          tone={failure.code === 'result_schema_invalid' ? 'info' : 'error'}
          className="sess-relation-facts"
        >
          {failure.code === 'result_schema_invalid'
            ? interfaceCopy('结果校验未通过')
            : interfaceCopy('子任务执行失败')}
        </StatusNotice>
      )}
      {typeof resultSummary === 'string' && state === 'settled' && p.resultValid !== false && (
        <p className="sess-relation-facts">{resultSummary.slice(0, 300)}</p>
      )}
      {children}
    </Disclosure>
  );
}
