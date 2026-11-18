import type { KeyboardEvent, ReactNode } from 'react';
import { Button } from './Controls';
import './ViewTabs.css';

/** Controlled view choices preserve keyboard access for tabs and list filters. */
export function ViewTabs<T extends string>({
  id,
  value,
  onChange,
  label,
  items,
  panelId,
  appearance = 'line',
  mode = 'tabs'
}: {
  id: string;
  panelId?: string;
  appearance?: 'line' | 'segmented' | 'pills';
  mode?: 'tabs' | 'filters';
  value: T;
  onChange: (value: T) => void;
  label: string;
  items: readonly { key: T; label: ReactNode }[];
}) {
  return (
    <div
      className={appearance === 'pills' ? 'tm-option-pills' : 'keeco-view-tabs'}
      data-appearance={appearance}
      data-mode={mode}
      role={mode === 'filters' ? 'group' : 'tablist'}
      aria-label={label}
    >
      {items.map((item, index) => {
        const props = {
          id: `${id}-${item.key}-tab`,
          role: mode === 'filters' ? undefined : 'tab',
          'aria-controls': mode === 'filters' ? undefined : (panelId ?? `${id}-${item.key}`),
          'aria-selected': mode === 'filters' ? undefined : value === item.key,
          'aria-pressed': mode === 'filters' ? value === item.key : undefined,
          tabIndex: mode === 'filters' ? undefined : value === item.key ? 0 : -1,
          onClick: () => onChange(item.key),
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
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
          }
        };
        return appearance === 'pills' ? (
          <Button key={item.key} htmlType="button" {...props}>
            {item.label}
          </Button>
        ) : (
          <button key={item.key} type="button" className="keeco-view-tab" {...props}>
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
