import { SettingsRow } from '@keeco/components/advanced/PageSkeletons';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import './PluginConnectionSection.css';

export function PluginConnectionRow({
  icon: Icon,
  name,
  status,
  tone,
  description,
  children
}: {
  icon: LucideIcon;
  name: string;
  status?: string;
  tone?: 'success' | 'warning' | undefined;
  description?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      className="plugin-connection-row"
      label={
        <span className="plugin-connection-row-title">
          <Icon size={17} aria-hidden />
          <strong>{name}</strong>
          {status && (
            <span className="plugin-connection-state" data-tone={tone}>
              {status}
            </span>
          )}
        </span>
      }
      description={description}
    >
      {children}
    </SettingsRow>
  );
}
