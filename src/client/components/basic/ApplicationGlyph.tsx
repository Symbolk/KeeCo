import type { ComponentType, CSSProperties } from 'react';
import './ApplicationGlyph.css';

/** Application identities reuse the shared catalog artwork without an enclosing tile. */
export function ApplicationGlyph({
  icon: Icon,
  size = 20,
  className = ''
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`keeco-app-glyph ${className}`}
      aria-hidden="true"
      style={{ '--keeco-glyph-size': `${size}px` } as CSSProperties}
    >
      <Icon size={size} />
    </span>
  );
}
