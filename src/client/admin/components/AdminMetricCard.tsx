import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export type AdminMetricTone = 'blue' | 'green' | 'purple' | 'orange' | 'red' | 'teal';

interface AdminMetricCardProps {
  icon: LucideIcon;
  label: string;
  meta: ReactNode;
  tone: AdminMetricTone;
  value: ReactNode;
}

export function AdminMetricCard({ icon: Icon, label, meta, tone, value }: AdminMetricCardProps) {
  return (
    <article className={`admin-ui-kpi-card admin-ui-tone-${tone}`}>
      <span className="admin-ui-kpi-icon">
        <Icon size={24} />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        <em>{meta}</em>
      </div>
    </article>
  );
}
