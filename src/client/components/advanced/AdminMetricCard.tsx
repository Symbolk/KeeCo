import type { CSSProperties, ReactNode } from 'react';
import './AdminMetricCard.css';
import type { LucideIcon } from 'lucide-react';

export type AdminMetricTone = 'blue' | 'green' | 'purple' | 'orange' | 'red' | 'teal';

interface AdminMetricCardProps {
  icon: LucideIcon;
  label: string;
  meta?: ReactNode;
  tone: AdminMetricTone;
  value: ReactNode;
}

export function AdminMetricCard({ icon: Icon, label, meta, tone, value }: AdminMetricCardProps) {
  return (
    <article
      className="keeco-metric-card"
      style={
        {
          '--metric-color': `var(--ant-color-${tone === 'red' ? 'error' : tone === 'orange' ? 'warning' : tone === 'green' ? 'success' : tone === 'purple' ? 'primary' : 'info'})`
        } as CSSProperties
      }
    >
      <span className="keeco-metric-icon">
        <Icon size={24} />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        {meta != null && <em>{meta}</em>}
      </div>
    </article>
  );
}

/** Cards keep a readable width in both application windows and mobile layouts. */
export function AdminMetricGrid({ children }: { children: ReactNode }) {
  return <section className="keeco-metric-grid">{children}</section>;
}
