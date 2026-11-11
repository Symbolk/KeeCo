import { applicationCatalog } from '@keeco/shared/applications/catalog';
import { ApplicationGlyph as SharedApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import type { LucideIcon } from 'lucide-react';
import './ApplicationIcon.css';

// Numeric identifiers remain only for legacy widget callers; all symbols come from the catalog.
const applicationSymbols = [
  'files',
  'knowledge',
  'memory',
  'agents',
  'automation',
  'market',
  'settings',
  'session',
  'conversion'
] as const;

export function ApplicationIcon({
  index,
  className = '',
  icon
}: {
  index: number;
  className?: string;
  icon?: LucideIcon;
  /** @deprecated Application icons use the current surface color. */
  tone?: string;
}) {
  const Icon = icon ?? applicationCatalog[applicationSymbols[index] ?? 'applications'].icon;
  return (
    <span
      aria-hidden="true"
      className={`desktop-application-artwork desktop-application-symbol ${className}`}
    >
      <SharedApplicationGlyph icon={Icon} />
    </span>
  );
}
