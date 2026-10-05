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
  title,
  category,
  status,
  running,
  open,
  onToggle,
  children
}: {
  label: string;
  title?: string;
  category: string;
  status?: string;
  running: boolean;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const Icon = toolIcon(category);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={label}
      title={title}
      className="sess-zcode-summary"
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onToggle();
        }
      }}
    >
      <Icon size={16} aria-hidden />
      <span className="sess-zcode-primary" data-running={running || undefined}>
        {children}
      </span>
      {status ? (
        <>
          <span className="sess-zcode-separator" aria-hidden>
            ·
          </span>
          <span className="sess-zcode-status">{status}</span>
        </>
      ) : null}
      <ChevronRight size={16} className="sess-zcode-chevron" aria-hidden />
    </div>
  );
}
