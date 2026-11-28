import type { CSSProperties } from 'react';
import './LoadingLogo.css';

/** Decorative indicator. The owning status or control supplies its accessible label. */
export function LoadingLogo({
  size = '1em',
  tone = 'neutral',
  className,
  style,
  'aria-label': label
}: {
  size?: number | string;
  tone?: 'neutral' | 'inherit';
  className?: string;
  style?: CSSProperties;
  'aria-label'?: string;
}) {
  return (
    <span
      className={['loading-logo', className].filter(Boolean).join(' ')}
      data-tone={tone}
      style={
        {
          ...style,
          '--loading-logo-size': typeof size === 'number' ? `${size}px` : size
        } as CSSProperties
      }
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span className="loading-logo-mark" />
    </span>
  );
}
