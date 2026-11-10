import { Form, Tooltip } from '@keeco/components/basic';
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SandboxLockedControlProps {
  label: string;
  reason: string;
  children: ReactNode;
  /** Optional data-field marker for validation jump targets. */
  field?: string;
}

/** Visible locked control: renders the child disabled with a lock affordance. */
export function SandboxLockedControl({
  label,
  reason,
  children,
  field
}: SandboxLockedControlProps) {
  return (
    <Form.Item
      label={
        <span className="agent-sandbox-locked-label">
          {label}
          <Tooltip title={reason}>
            <Lock size={12} aria-label={`已锁定：${reason}`} />
          </Tooltip>
        </span>
      }
      extra={reason}
      data-field={field}
    >
      <div className="agent-sandbox-locked-control" aria-disabled="true">
        {children}
      </div>
    </Form.Item>
  );
}
