import { useId, type HTMLAttributes, type ReactNode } from 'react';
import './SystemCard.css';

export interface SystemCardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode;
  icon?: ReactNode;
  headerStart?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  variant?: 'standard' | 'inset';
  headingClassName?: string;
  bodyClassName?: string;
}

/** A platform-aware surface with consistent title, action, body and footer slots. */
export function SystemCard({
  title,
  icon,
  headerStart,
  action,
  footer,
  children,
  className = '',
  headingClassName = '',
  bodyClassName = '',
  variant = 'standard',
  ...props
}: SystemCardProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      {...props}
      className={`keeco-surface keeco-system-card keeco-system-card-${variant} ${className}`}
    >
      <header className={`keeco-system-card-heading ${headingClassName}`}>
        {headerStart}
        {icon}
        <h2 id={headingId}>{title}</h2>
        {action && <span className="keeco-system-card-action">{action}</span>}
      </header>
      <div className={`keeco-system-card-body ${bodyClassName}`}>{children}</div>
      {footer && <footer className="keeco-system-card-footer">{footer}</footer>}
    </section>
  );
}
