import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProcessEntry, TimelineEntry } from './timelinePresentation';
import type { SessionItemView } from './types';
import { callFamily, hasPendingApproval, presentCall, record } from './callPresentation';

/** Results precede this disclosure. Failures and decisions remain outside its fold. */
export default function ProcessDisclosure({
  process,
  items,
  renderEntry,
  children
}: {
  process: ProcessEntry;
  items: readonly SessionItemView[];
  renderEntry: (entry: TimelineEntry) => ReactNode;
  children?: ReactNode;
}) {
  useTranslation();
  const phase = process.settled ? 'settled' : 'active';
  const [choice, setChoice] = useState<{ phase: string; open: boolean }>();
  const open = choice?.phase === phase && choice.open;
  const urgent = (entry: TimelineEntry) => {
    if (entry.kind !== 'item') return false;
    return callFamily([entry.item], items).some((item) => {
      const payload = record(item.payload);
      const decision = record(payload?.decision);
      if (
        decision?.providerKind === 'human' &&
        ['pending', 'answered'].includes(String(decision.status))
      )
        return true;
      if (hasPendingApproval(payload)) return true;
      if (process.currentRunId && payload?.runId !== process.currentRunId) return false;
      const call = presentCall(payload);
      return (
        item.kind === 'call' &&
        call.role === 'call' &&
        call.category !== 'model' &&
        ['failed', 'unknown', 'waiting'].includes(call.status)
      );
    });
  };
  const urgentEntries = process.entries.filter(urgent);
  const ordinary = process.entries.filter((entry) => !urgentEntries.includes(entry));
  const roots = process.entries.flatMap((entry) => (entry.kind === 'item' ? [entry.item] : []));
  const categories = new Map<string, number>();
  for (const item of callFamily(roots, items)) {
    if (item.kind !== 'call') continue;
    const call = presentCall(item.payload);
    if (call.role !== 'call' || call.category === 'model') continue;
    const label =
      (
        {
          command: '运行命令',
          edit: '修改文件',
          read: '读取资料',
          search: '检索',
          web: '读取网页',
          memory: '记忆操作',
          question: '提问',
          team: '委派任务',
          plugin: '准备工具'
        } as Record<string, string>
      )[call.category] ?? '工具操作';
    categories.set(label, (categories.get(label) ?? 0) + 1);
  }
  const summary = [...categories]
    .map(([label, count]) => `${interfaceCopy(label)} ${count} ${interfaceCopy('次')}`)
    .join('、');
  const outcome =
    process.outcome === 'failed'
      ? interfaceCopy('执行遇到问题')
      : ['canceled', 'cancelled'].includes(process.outcome ?? '')
        ? interfaceCopy('已取消')
        : process.outcome === 'unknown'
          ? interfaceCopy('运行状态待确认')
          : undefined;
  const observation =
    process.observation === 'unavailable'
      ? interfaceCopy('同步暂不可用，正在重试')
      : process.observation === 'partial'
        ? interfaceCopy('已同步部分记录')
        : undefined;
  const label = [interfaceCopy('处理过程'), summary, outcome, observation]
    .filter(Boolean)
    .join(' · ');
  return (
    <section
      className="sess-process"
      aria-label={interfaceCopy('处理过程')}
      data-running={process.running || undefined}
    >
      {urgentEntries.map(renderEntry)}
      <ControlButton
        className="sess-process-toggle"
        htmlType="button"
        aria-expanded={open}
        onClick={() => setChoice({ phase, open: !open })}
      >
        <span className="sess-process-label">{label}</span>
        <ChevronRight size={14} className="sess-process-chevron" aria-hidden />
      </ControlButton>
      {open ? (
        <div className="sess-process-body">
          {ordinary.map(renderEntry)}
          {children}
        </div>
      ) : null}
    </section>
  );
}
