import { forwardRef, type HTMLAttributes } from 'react';
import './ActionSurface.css';

export interface ActionSurfaceProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  selected?: boolean;
  onActivate: () => void;
}

/** A content-rich action with keyboard parity, without nesting buttons inside buttons. */
export const ActionSurface = forwardRef<HTMLDivElement, ActionSurfaceProps>(function ActionSurface(
  { selected, onActivate, onKeyDown, className, ...props },
  ref
) {
  return (
    <div
      {...props}
      ref={ref}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      className={['keeco-action-surface', className].filter(Boolean).join(' ')}
      onClick={onActivate}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onActivate();
        }
      }}
    />
  );
});
