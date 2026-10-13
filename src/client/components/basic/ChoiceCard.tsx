import { Radio, type RadioProps } from 'antd';
import type { ReactNode } from 'react';
import './ChoiceCard.css';
export interface ChoiceCardProps extends Omit<
  RadioProps,
  'children' | 'className' | 'style' | 'title'
> {
  label: string;
  description?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
}
/** A radio choice with optional explanatory content; appearance belongs to the library. */
export function ChoiceCard({ label, description, hint, icon, badge, ...props }: ChoiceCardProps) {
  return (
    <Radio {...props} className="keeco-choice-card" aria-label={label}>
      <span className="keeco-choice-card-content">
        {icon && (
          <span className="keeco-choice-card-icon" aria-hidden>
            {icon}
          </span>
        )}
        <span className="keeco-choice-card-copy">
          <strong>
            {label}
            {badge && <small>{badge}</small>}
          </strong>
          {description && <span>{description}</span>}
          {hint && <small>{hint}</small>}
        </span>
      </span>
    </Radio>
  );
}
