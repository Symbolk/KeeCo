import type { ReactNode } from 'react';
import { StateIcon } from './StatusNotice';
import './ContentState.css';

/** A shared, unboxed state for content that is loading, unavailable, or empty. */
export function ContentState({
  title,
  description,
  actions,
  busy = false,
  tone = 'neutral',
  layout = 'section',
  icon
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
  tone?: 'neutral' | 'error' | 'warning';
  /** Fill and center within the owning page or content pane. */
  layout?: 'section' | 'fill';
  icon?: ReactNode;
}) {
  return (
    <section
      className={`content-state content-state--${layout} content-state--${tone}`}
      role={tone !== 'neutral' ? 'alert' : busy ? 'status' : undefined}
      aria-busy={busy || undefined}
    >
      <div className="content-state-symbol" aria-hidden>
        {busy ? (
          <StateIcon tone="loading" size={32} />
        ) : (
          (icon ?? <StateIcon tone={tone} size={32} />)
        )}
      </div>
      <div className="content-state-heading">
        <h2>{title}</h2>
      </div>
      {description && <div className="content-state-description">{description}</div>}
      {actions && <div className="content-state-actions">{actions}</div>}
    </section>
  );
}
