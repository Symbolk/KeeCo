import { Children, type HTMLAttributes, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, Inbox, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import './StatusNotice.css';

export type NoticeTone = 'error' | 'warning' | 'info' | 'success' | 'neutral' | 'loading';

/** A visual cue accompanies the message; the text remains its accessible name. */
export function StateIcon({ tone = 'neutral', size = 18 }: { tone?: NoticeTone; size?: number }) {
  const Icon = {
    error: CircleAlert,
    warning: TriangleAlert,
    info: Info,
    success: CircleCheck,
    neutral: Inbox,
    loading: LoaderCircle
  }[tone];
  return (
    <Icon className={`state-icon state-icon--${tone}`} size={size} aria-hidden focusable="false" />
  );
}

/** Local feedback keeps the surrounding form, list and draft mounted. */
export function StatusNotice({
  as: Tag = 'div',
  tone = 'info',
  children,
  actions,
  className,
  role,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, 'children'> & {
  as?: 'div' | 'p' | 'span' | 'section' | 'small' | 'strong';
  tone?: NoticeTone;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const inline = Tag === 'span' || Tag === 'small' || Tag === 'strong';
  const Body = Tag === 'div' || Tag === 'section' ? 'div' : 'span';
  const populated =
    Children.toArray(children).some((child) => typeof child !== 'string' || child.trim()) ||
    Boolean(actions);
  return (
    <Tag
      {...props}
      className={[
        'status-notice',
        `status-notice--${tone}`,
        inline && 'status-notice--inline',
        !populated && 'status-notice--empty',
        className
      ]
        .filter(Boolean)
        .join(' ')}
      role={role ?? (tone === 'error' ? 'alert' : undefined)}
      aria-busy={tone === 'loading' || props['aria-busy'] || undefined}
    >
      {populated && <StateIcon tone={tone} />}
      {populated && <Body className="status-notice-content">{children}</Body>}
      {actions && <Body className="status-notice-actions">{actions}</Body>}
    </Tag>
  );
}
