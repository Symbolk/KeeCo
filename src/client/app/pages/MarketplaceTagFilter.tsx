import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { LucideIcon } from 'lucide-react';
import './MarketplaceTagFilter.css';

export interface MarketplaceTagOption<Value extends string = string> {
  label: string;
  value: Value;
  icon?: LucideIcon;
}

export function MarketplaceTagFilter<Value extends string>({
  ariaLabel,
  options,
  value,
  onChange
}: {
  ariaLabel: string;
  options: MarketplaceTagOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div
      className="marketplace-tag-filter tm-option-switch"
      role="listbox"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
    >
      {options.map((option) => {
        const selected = value === option.value;
        const Icon = option.icon;
        return (
          <ControlButton
            key={option.value}
            htmlType="button"
            role="option"
            aria-selected={selected}
            className={`marketplace-tag-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {Icon ? <Icon size={14} strokeWidth={1.75} aria-hidden /> : null}
            <span>{option.label}</span>
          </ControlButton>
        );
      })}
    </div>
  );
}
