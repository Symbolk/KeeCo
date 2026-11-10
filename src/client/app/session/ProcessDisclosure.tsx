import { approvalResultStatus } from '../genui/approvalPresentation';
import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProcessEntry, TimelineEntry } from './timelinePresentation';
import type { SessionItemView } from './types';
import {
  callFamily,
  hasPendingApproval,
  delegationGroups,
  presentCall,
  record
} from './callPresentation';
import { ExecutionUsage } from './ExecutionRelation';
import { QuestionResultSequence } from './QuestionResultSequence';

/** Keep every step in order, including failures. Folding never reparents a step. */
export default function ProcessDisclosure({
  process,
  inline = [],
  answer,
  items,
  renderEntry,
  background = false
}: {
  process?: ProcessEntry | undefined;
  inline?: TimelineEntry[];
  answer?: TimelineEntry | undefined;
  items: readonly SessionItemView[];
  renderEntry: (entry: TimelineEntry) => ReactNode;
  background?: boolean;
}) {
  useTranslation();
  // Finishing a task must not close content the user is reading.
  const [wasRunning, setWasRunning] = useState(Boolean(process?.running));
  if (process?.running && !wasRunning) setWasRunning(true);
  const [choice, setChoice] = useState<{ background: boolean; open: boolean }>();
  const open =
    choice?.background === background
      ? choice.open
      : !background && (wasRunning || Boolean(process?.running));
  const entries = [...(process?.entries ?? inline), ...(answer ? [answer] : [])];
  const urgent = (entry: TimelineEntry) => {
    if (entry.kind !== 'item') return false;
    // Folding execution details must not hide the user's answers (or skips).
    // The renderer itself suppresses questions that are still open in the dock.
    if (entry.item.kind === 'question' || (!background && entry.item.kind === 'plan')) return true;
    if (typeof record(entry.item.payload)?.delegationId === 'string') return true;
    return callFamily([entry.item], items).some((item) => {
      const payload = record(item.payload);
      const decision = record(payload?.decision);
      if (
        decision?.providerKind === 'human' &&
        ['pending', 'answered'].includes(String(decision.status))
      )
        return true;
      if (hasPendingApproval(payload) || approvalResultStatus(payload)) return true;
      const call = presentCall(payload);
      return (
        item.kind === 'call' &&
        call.role === 'call' &&
        ['failed', 'unknown', 'waiting'].includes(call.status)
      );
    });
  };
  const roots = (process?.entries ?? []).flatMap((entry) =>
    entry.kind === 'item' ? [entry.item] : []
  );
  const family = callFamily(roots, items);
  const branches = family.filter((item) => typeof record(item.payload)?.delegationId === 'string');
  const returned = branches.filter((item) => {
    const p = record(item.payload);
    return (
      p?.resultValid !== false &&
      ['settled', 'succeeded'].includes(String(p?.delegationState ?? p?.status))
    );
  });
  const parallel = delegationGroups(family);
  const relation =
    branches.length > 0 ||
    family.some((item) => item.kind === 'call' && presentCall(item.payload).category === 'model');
  const categories = new Map<string, number>();
  for (const item of family) {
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
    process?.outcome === 'failed'
      ? interfaceCopy('执行遇到问题')
      : ['canceled', 'cancelled'].includes(process?.outcome ?? '')
        ? interfaceCopy('已取消')
        : process?.outcome === 'unknown'
          ? interfaceCopy('运行状态待确认')
          : undefined;
  const observation =
    process?.observation === 'unavailable'
      ? interfaceCopy('同步暂不可用，正在重试')
      : process?.observation === 'partial'
        ? interfaceCopy('已同步部分记录')
        : undefined;
  const label = [
    interfaceCopy(relation ? '执行关系' : '处理过程'),
    branches.length
      ? interfaceCopy('{{v0}} / {{v1}} 子任务返回', { v0: returned.length, v1: branches.length })
      : summary,
    outcome,
    observation
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section
      className={process ? 'sess-process' : undefined}
      aria-label={process ? interfaceCopy('处理过程') : undefined}
      data-running={process?.running || undefined}
      data-expanded={open}
    >
      {process ? (
        <ControlButton
          className="sess-process-toggle"
          htmlType="button"
          aria-expanded={open}
          onClick={() => setChoice({ background, open: !open })}
        >
          <span className="sess-process-label">{label}</span>
          <ChevronRight size={14} className="sess-process-chevron" aria-hidden />
        </ControlButton>
      ) : null}
      <div className={process ? 'sess-process-body' : undefined}>
        <QuestionResultSequence
          entries={entries}
          parallelGroup={
            open
              ? (entry) => (entry.kind === 'item' ? parallel.get(entry.item.itemId) : undefined)
              : undefined
          }
          renderEntry={(entry) => {
            const content =
              !process || entry === answer || open || urgent(entry) ? renderEntry(entry) : null;
            if (entry.kind === 'item' && entry.item.kind === 'question' && content == null)
              return null;
            return (
              <div
                key={entry.kind === 'item' ? entry.item.itemId : entry.itemId}
                data-process-item-id={entry.kind === 'item' ? entry.item.itemId : entry.itemId}
                data-final-answer={entry === answer || undefined}
                hidden={!!process && entry !== answer && !open && !urgent(entry)}
              >
                {content}
              </div>
            );
          }}
        />
        {process && open && relation && <ExecutionUsage items={family} />}
      </div>
    </section>
  );
}
