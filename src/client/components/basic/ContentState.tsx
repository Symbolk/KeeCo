import { Spin } from 'antd';
import type { ReactNode } from 'react';
import './ContentState.css';

/** A shared, unboxed state for content that is loading, unavailable, or empty. */
export function ContentState({
  title,
  description,
  actions,
  busy = false,
  tone = 'neutral',
  layout = 'section'
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
  tone?: 'neutral' | 'error' | 'warning';
  /** Fill and center within the owning page or content pane. */
  layout?: 'section' | 'fill';
}) {
  return (
    <section
      className={`content-state content-state--${layout}`}
      role={tone !== 'neutral' ? 'alert' : busy ? 'status' : undefined}
      aria-busy={busy || undefined}
    >
      <div className="content-state-heading">
        {busy && <Spin size="small" />}
        <h2>{title}</h2>
      </div>
      {description && <div className="content-state-description">{description}</div>}
      {actions && <div className="content-state-actions">{actions}</div>}
    </section>
  );
}
