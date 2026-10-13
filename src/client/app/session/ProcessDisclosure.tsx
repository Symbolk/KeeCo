import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProcessEntry } from './timelinePresentation';
/** The live state of a running turn is shown once, at the bottom of the
 * turn; this header only names and folds the steps. */
export default function ProcessDisclosure({
  process,
  children
}: {
  process: ProcessEntry;
  children: ReactNode;
}) {
  const phase = process.settled ? 'settled' : 'active';
  const [choice, setChoice] = useState<{ phase: string; open: boolean }>();
  const failed = process.outcome === 'failed';
  const stopped = ['canceled', 'cancelled'].includes(process.outcome ?? '');
  const open =
    process.attention || (choice?.phase === phase ? choice.open : !process.settled || failed);
  const label = process.attention
    ? '等待你的确认'
    : failed
      ? '执行遇到问题'
      : stopped
        ? '已停止'
        : process.settled && process.duration
          ? `用时 ${process.duration}`
          : '处理过程';
  return (
    <section
      className="sess-process"
      aria-label="处理过程"
      data-running={process.running || undefined}
    >
      <ControlButton
        className="sess-process-toggle"
        htmlType="button"
        aria-expanded={open}
        aria-disabled={process.attention || undefined}
        onClick={() => {
          if (!process.attention) setChoice({ phase, open: !open });
        }}
      >
        <span className="sess-process-label">{label}</span>
        <ChevronRight size={14} className="sess-process-chevron" aria-hidden />
      </ControlButton>
      {open ? <div className="sess-process-body">{children}</div> : null}
    </section>
  );
}
