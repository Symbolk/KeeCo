import { useEffect, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, ChevronDown } from 'lucide-react';
import type { MatterMessageAssignmentView } from '@keeco/shared/api';
import './collaborationMessageMatter.css';

/**
 * Lightweight, correctable matter tags for one chat message. Explicit
 * relations show as settled labels; low-confidence suggestions render as
 * correctable hints that never interrupt the conversation. Assignment always
 * targets the matter bound to this collaboration — execution contexts remain
 * governed by the run's own matter binding.
 */
export function CollaborationMessageMatter({
  messageId,
  collaborationId,
  assignments,
  boundMatters,
  onAssign
}: {
  messageId: string;
  collaborationId: string;
  assignments: MatterMessageAssignmentView[];
  boundMatters: Array<{ matterId: string; title: string }>;
  onAssign?: (input: { collaborationId: string; messageIds: string[]; matterId: string }) => void;
}) {
  const own = useMemo(
    () => assignments.filter((item) => item.messageId === messageId),
    [assignments, messageId]
  );
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (!boundMatters.length) return null;
  const explicit = own.filter((item) => item.source === 'explicit');
  const suggested = own.filter((item) => item.source === 'suggested');
  const assignedIds = new Set(own.map((item) => item.matterId));
  return (
    <span className="collaboration-message-matter" ref={rootRef}>
      {explicit.map((item) => (
        <span className="collaboration-message-matter-tag is-explicit" key={item.assignmentId}>
          <BriefcaseBusiness size={11} aria-hidden />
          {item.matterTitle}
        </span>
      ))}
      {suggested.map((item) => (
        <span
          className="collaboration-message-matter-tag is-suggested"
          key={item.assignmentId}
          title="系统建议的归属，可更正"
        >
          {item.matterTitle}
        </span>
      ))}
      {onAssign ? (
        <button
          type="button"
          className="collaboration-message-matter-correct"
          aria-expanded={open}
          aria-label={own.length ? '更正事项归属' : '关联事项'}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown size={11} aria-hidden />
          {own.length ? '更正归属' : '关联事项'}
        </button>
      ) : null}
      {open ? (
        <span
          className="collaboration-message-matter-options"
          role="listbox"
          aria-label="可关联的事项"
        >
          {boundMatters.map((matter) => (
            <button
              type="button"
              key={matter.matterId}
              role="option"
              aria-selected={assignedIds.has(matter.matterId)}
              onClick={() => {
                setOpen(false);
                onAssign?.({
                  collaborationId,
                  messageIds: [messageId],
                  matterId: matter.matterId
                });
              }}
            >
              {matter.title}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}
