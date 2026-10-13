import { forwardRef, type PropsWithChildren } from 'react';
import './FloatingControls.css';

export interface FloatingControlsProps extends PropsWithChildren {
  label: string;
  placement?: 'start' | 'end' | 'top-end';
  surface?: boolean;
}
/** Canvas/preview actions share placement, scrolling, touch targets and theme surface. */
export const FloatingControls = forwardRef<HTMLElement, FloatingControlsProps>(
  function FloatingControls({ label, placement = 'end', surface = true, children }, ref) {
    return (
      <aside
        ref={ref}
        aria-label={label}
        className="keeco-floating-controls"
        data-placement={placement}
        data-surface={surface}
      >
        {children}
      </aside>
    );
  }
);
export function FloatingControlGroup({ children }: PropsWithChildren) {
  return <div className="keeco-floating-controls-group">{children}</div>;
}
export function FloatingControlDivider() {
  return <span className="keeco-floating-controls-divider" aria-hidden />;
}
