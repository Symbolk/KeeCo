import { useId, type ReactNode } from 'react';
import { Button, Tooltip } from '@keeco/components/basic';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import './OfficeToolbarChrome.css';

/** Format-specific tabs; arrow keys move focus without taking the document selection. */
export function OfficeToolbarTabs({
  tabs,
  active,
  onChange,
  children,
  label
}: {
  tabs: readonly string[];
  active: string;
  onChange: (tab: string) => void;
  children: ReactNode;
  label: string;
}) {
  const id = useId();
  return (
    <section className="office-command-ribbon" aria-label={label}>
      <div className="office-command-tabs" role="tablist" aria-label={label}>
        {tabs.map((tab, index) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-selected={active === tab}
            aria-controls={`${id}-panel`}
            tabIndex={active === tab ? 0 : -1}
            onMouseDown={(event) => {
              if (event.currentTarget.ownerDocument.activeElement?.getAttribute('role') !== 'tab')
                event.preventDefault();
            }}
            onClick={() => onChange(tab)}
            onKeyDown={(event) => {
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? tabs.length - 1
                    : event.key === 'ArrowRight'
                      ? (index + 1) % tabs.length
                      : event.key === 'ArrowLeft'
                        ? (index + tabs.length - 1) % tabs.length
                        : undefined;
              if (next === undefined) return;
              event.preventDefault();
              onChange(tabs[next]!);
              const buttons =
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  '[role="tab"]'
                );
              buttons?.item(next).focus();
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${tabs.indexOf(active)}`}
        className="office-command-panel"
      >
        {children}
      </div>
    </section>
  );
}

export function OfficeCommandGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="office-command-group" role="group" aria-label={label}>
      <div className="office-command-group-items">{children}</div>
      <span className="office-command-group-label">{label}</span>
    </div>
  );
}

/** Visible capability roadmap, never a clickable command that silently does nothing. */
export function OfficePendingCommand({
  label,
  icon: Icon,
  compact = false,
  dropdown = false,
  reason = '此功能暂未接入'
}: {
  label: string;
  icon: LucideIcon;
  compact?: boolean;
  dropdown?: boolean;
  reason?: string;
}) {
  return (
    <Tooltip title={`${label} · ${reason}`}>
      <span className="office-pending-command" tabIndex={0} aria-label={`${label} · ${reason}`}>
        <Button type="text" size="small" disabled aria-label={label}>
          <Icon size={15} aria-hidden />
          {compact ? null : <span>{label}</span>}
          {dropdown ? <ChevronDown size={10} aria-hidden /> : null}
        </Button>
      </span>
    </Tooltip>
  );
}
