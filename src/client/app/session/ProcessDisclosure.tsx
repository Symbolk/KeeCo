import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProcessEntry } from './timelinePresentation';
import { presentCall } from './callPresentation';
/** The live state of a running turn is shown once, at the bottom of the
 * turn; this header only names and folds the steps. */
export default function ProcessDisclosure({
  process,
  defaultCollapsed = false,
  children
}: {
  process: ProcessEntry;
  defaultCollapsed?: boolean;
  children: ReactNode;
}) {
  useTranslation();
  const phase = process.settled ? 'settled' : 'active';
  const [choice, setChoice] = useState<{ phase: string; open: boolean }>();
  const failed = process.outcome === 'failed';
  const stopped = ['canceled', 'cancelled'].includes(process.outcome ?? '');
  const exceptionalCalls = process.entries.filter((entry) => {
    if (entry.kind !== 'item' || entry.item.kind !== 'call') return false;
    const call = presentCall(entry.item.payload);
    return (
      call.role === 'call' &&
      call.category !== 'model' &&
      ['failed', 'unknown'].includes(call.status)
    );
  }).length;
  const choicePhase = `${phase}:${defaultCollapsed ? exceptionalCalls : 0}`;
  const open =
    process.attention ||
    (choice?.phase === choicePhase
      ? choice.open
      : failed || (defaultCollapsed ? exceptionalCalls > 0 : !process.settled));
  const label = process.attention
    ? interfaceCopy('等待你的确认')
    : failed
      ? interfaceCopy('执行遇到问题')
      : stopped
        ? interfaceCopy('已停止')
        : process.settled && process.duration
          ? interfaceCopy('用时 {{v0}}', { v0: process.duration })
          : interfaceCopy('处理过程');
  return (
    <section
      className="sess-process"
      aria-label={interfaceCopy('处理过程')}
      data-running={process.running || undefined}
    >
      <ControlButton
        className="sess-process-toggle"
        htmlType="button"
        aria-expanded={open}
        aria-disabled={process.attention || undefined}
        onClick={() => {
          if (!process.attention) setChoice({ phase: choicePhase, open: !open });
        }}
      >
        <span className="sess-process-label">{label}</span>
        {exceptionalCalls > 0 ? (
          <span>
            · {exceptionalCalls} {interfaceCopy('次调用异常')}
          </span>
        ) : null}
        <ChevronRight size={14} className="sess-process-chevron" aria-hidden />
      </ControlButton>
      {open ? <div className="sess-process-body">{children}</div> : null}
    </section>
  );
}
