import { forwardRef, type HTMLAttributes } from 'react';
import './ResizeHandle.css';

export type ResizeHandleCorner = 'nw' | 'ne' | 'sw' | 'se';
export interface ResizeHandleProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'className' | 'style' | 'role' | 'tabIndex'
> {
  corner: ResizeHandleCorner;
}

/** Canvas owners supply geometry changes; the shared handle owns hit area and focus. */
export const ResizeHandle = forwardRef<HTMLSpanElement, ResizeHandleProps>(function ResizeHandle(
  { corner, ...props },
  ref
) {
  return (
    <span
      {...props}
      ref={ref}
      role="slider"
      tabIndex={0}
      className={`keeco-resize-handle keeco-resize-handle-${corner}`}
    />
  );
});
