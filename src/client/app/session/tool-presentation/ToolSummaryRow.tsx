import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
/** Adapted from zai-org/ZCode ToolSummaryRow.tsx; Apache-2.0, see provenance.md. */
import type { ReactNode } from 'react';
import {
  ChevronRight,
  Wrench,
  Brain,
  Search,
  Globe,
  BookOpen,
  Pencil,
  Terminal,
  MessageCircle,
  Users,
  Puzzle,
  Sparkles
} from 'lucide-react';
export function toolIcon(category: string): typeof Wrench {
  return (
    (
      {
        model: Sparkles,
        memory: Brain,
        search: Search,
        web: Globe,
        read: BookOpen,
        edit: Pencil,
        command: Terminal,
        question: MessageCircle,
        team: Users,
        plugin: Puzzle
      } as Record<string, typeof Wrench>
    )[category] ?? Wrench
  );
}
export default function ToolSummaryRow({
  label,
  enterpriseProvided,
  title,
  category,
  status,
  running,
  open,
  onToggle,
  children,
  providerLink,
  fileLink
}: {
  label: string;
  enterpriseProvided?: boolean;
  title?: string;
  category: string;
  status?: string;
  running: boolean;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
  providerLink?: ReactNode;
  fileLink?: ReactNode;
}) {
  const Icon = toolIcon(category);
  return (
    <div className="sess-tool-summary" data-open={open}>
      {providerLink ? (
        <>
          <Puzzle size={16} aria-hidden />
          <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
          {providerLink}
          <span className="sess-tool-separator" aria-hidden>
            ·
          </span>
        </>
      ) : null}
      <ControlButton
        htmlType="button"
        className="sess-tool-summary-toggle"
        aria-expanded={open}
        aria-label={label}
        title={title}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onToggle();
          }
        }}
      >
        {!providerLink ? (
          <>
            <Icon size={16} aria-hidden />
            <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
          </>
        ) : null}
        <span className="sess-tool-primary" data-running={running || undefined}>
          {children}
        </span>
        <ChevronRight size={14} className="sess-tool-chevron" aria-hidden />
      </ControlButton>
      {fileLink}
      {status ? (
        <>
          <span className="sess-tool-separator" aria-hidden>
            ·
          </span>
          <span className="sess-tool-status">{status}</span>
        </>
      ) : null}
    </div>
  );
}
