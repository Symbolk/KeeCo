import type { CSSProperties, HTMLAttributes } from 'react';
import { overlayWidth, type OverlaySize } from './Overlays';
import './AnchoredPanel.css';

export interface AnchoredPanelProps extends Omit<HTMLAttributes<HTMLElement>, 'style'> {
  position: { x: number; y: number };
  overlaySize?: OverlaySize;
  onClose: () => void;
}

/** A nonmodal canvas panel whose capacity and edge clamping are library-owned. */
export function AnchoredPanel({
  position,
  overlaySize = 'navigation',
  onClose,
  onKeyDown,
  className,
  ...props
}: AnchoredPanelProps) {
  return (
    <section
      {...props}
      role="dialog"
      aria-modal="false"
      className={['keeco-anchored-panel', className].filter(Boolean).join(' ')}
      style={
        {
          '--keeco-panel-width': overlayWidth(overlaySize),
          '--keeco-panel-x': `${position.x}px`,
          '--keeco-panel-y': `${position.y}px`
        } as CSSProperties
      }
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    />
  );
}
