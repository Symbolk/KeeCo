import type { ReactNode } from 'react';
import './ViewTabs.css';

/** Controlled tabs whose panels can stay mounted in their owning view. */
export function ViewTabs<T extends string>({
  id,
  value,
  onChange,
  label,
  items,
  panelId,
  appearance = 'line'
}: {
  id: string;
  panelId?: string;
  appearance?: 'line' | 'segmented';
  value: T;
  onChange: (value: T) => void;
  label: string;
  items: readonly { key: T; label: ReactNode }[];
}) {
  return (
    <div className="keeco-view-tabs" data-appearance={appearance} role="tablist" aria-label={label}>
      {items.map((item, index) => (
        <button
          key={item.key}
          type="button"
          role="tab"
          className="keeco-view-tab"
          id={`${id}-${item.key}-tab`}
          aria-controls={panelId ?? `${id}-${item.key}`}
          aria-selected={value === item.key}
          tabIndex={value === item.key ? 0 : -1}
          onClick={() => onChange(item.key)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
            const target = items[next];
            if (target) {
              onChange(target.key);
              document.getElementById(`${id}-${target.key}-tab`)?.focus();
            }
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
