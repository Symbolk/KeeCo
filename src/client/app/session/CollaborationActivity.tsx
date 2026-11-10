import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { SessionItemView } from './types';
import { record } from './callPresentation';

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
export function collaborationActivities(items: readonly SessionItemView[]) {
  const rows = new Map<
    string,
    {
      id: string;
      title: string;
      state: string;
      waits: string[];
      failure?: string;
      runId?: string;
      parentRunId?: string;
      resultValid?: boolean;
    }
  >();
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
      title: typeof p.title === 'string' ? p.title : interfaceCopy('子任务'),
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

/** Uses only authorized delegation facts. Assistant prose is never task status. */
export default function CollaborationActivity({
  items,
  hasOlder = false
}: {
  items: readonly SessionItemView[];
  hasOlder?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const rows = collaborationActivities(items);
  if (!rows.length) return null;
  const done = rows.filter(
    (r) => ['settled', 'succeeded'].includes(r.state) && r.resultValid !== false
  ).length;
  const attention = rows.filter(
    (r) =>
      ['failed', 'awaiting_resolution', 'waiting_question'].includes(r.state) ||
      r.resultValid === false
  ).length;
  return (
    <Disclosure className="sess-activity" aria-label={interfaceCopy('协作活动')}>
      <Disclosure.Summary>
        {interfaceCopy('协作活动 · 已载入 ')}
        {rows.length}
        {interfaceCopy(' 项 · 完成 ')}
        {done}
        {interfaceCopy(' 项')}
        {attention ? interfaceCopy(' · 待关注 {{v0}} 项', { v0: attention }) : ''}
      </Disclosure.Summary>
      {hasOlder ? (
        <p className="sess-muted">
          {interfaceCopy('仅统计已载入的记录，较早活动可通过加载历史查看。')}
        </p>
      ) : null}
      <ol>
        {rows.slice(-100).map((row) => (
          <li key={row.id}>
            <Disclosure>
              <Disclosure.Summary>
                {row.title} ·{' '}
                {row.resultValid === false
                  ? interfaceCopy('结果校验未通过')
                  : (labels[row.state] ?? interfaceCopy('状态未知'))}
              </Disclosure.Summary>
              {row.failure ? <p role="status">{row.failure}</p> : null}
              {row.waits.length ? (
                <p>
                  {interfaceCopy('依赖任务：')}
                  {row.waits
                    .map((id) => rows.find((r) => r.id === id)?.title ?? '未载入的任务')
                    .join('；')}
                </p>
              ) : null}
              {row.runId ? (
                <p className="sess-muted">
                  {interfaceCopy('执行记录：')}
                  {row.runId}
                </p>
              ) : (
                <p className="sess-muted">{interfaceCopy('尚无执行记录')}</p>
              )}
              {row.parentRunId ? (
                <p className="sess-muted">
                  {interfaceCopy('来源运行：')}
                  {row.parentRunId}
                </p>
              ) : null}
            </Disclosure>
          </li>
        ))}
      </ol>
      {rows.length > 100 ? (
        <p className="sess-muted">
          {interfaceCopy('此处展示最近 100 项，完整记录保留在下方执行过程。')}
        </p>
      ) : null}
    </Disclosure>
  );
}
