import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionItemView } from './types';
import { record } from './callPresentation';

export interface CollaborationTask {
  id: string;
  title: string;
  state: string;
  waits: string[];
  failure?: string;
  runId?: string;
  parentRunId?: string;
  resultValid?: boolean;
}

const labels: Record<string, string> = {
  pending: '等待调度',
  dispatched: '已派发',
  waiting_question: '等待答复',
  awaiting_resolution: '等待处理',
  settled: '已完成',
  succeeded: '已完成',
  failed: '失败',
  canceled: '已停止',
  cancelled: '已停止'
};
export function collaborationActivities(items: readonly SessionItemView[], language?: string) {
  const rows = new Map<string, CollaborationTask>();
  for (const item of items) {
    const p = record(item.payload);
    if (
      item.kind !== 'call' ||
      p?.lastEventType !== 'delegation.updated' ||
      typeof p.delegationId !== 'string'
    )
      continue;
    rows.set(p.delegationId, {
      id: p.delegationId,
      title: typeof p.title === 'string' ? p.title : interfaceCopy('子任务', {}, language),
      state:
        typeof p.delegationState === 'string' ? p.delegationState : String(p.status ?? 'unknown'),
      waits: Array.isArray(p.waitFor)
        ? p.waitFor.filter((x): x is string => typeof x === 'string')
        : [],
      ...(typeof record(p.failure)?.message === 'string'
        ? { failure: String(record(p.failure)!.message) }
        : {}),
      ...(typeof p.childRunId === 'string' ? { runId: p.childRunId } : {}),
      ...(typeof p.parentRunId === 'string' ? { parentRunId: p.parentRunId } : {}),
      ...(typeof p.resultValid === 'boolean' ? { resultValid: p.resultValid } : {})
    });
  }
  return [...rows.values()];
}

export function taskStatus(task: CollaborationTask) {
  return interfaceCopy(
    task.resultValid === false ? '结果校验未通过' : (labels[task.state] ?? '状态未知')
  );
}
