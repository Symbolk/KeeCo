import { Check, type LucideIcon } from 'lucide-react';
import './MobileComposerMenu.css';

export interface MobileComposerMenuAction {
  id: string;
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  reason?: string;
  selected?: boolean;
  onSelect(): void;
}

/** Touch presentation of the shared composer's existing actions. */
export function MobileComposerMenu({ actions }: { actions: MobileComposerMenuAction[] }) {
  return (
    <div className="keeco-composer-add-actions">
      {actions.map(({ id, label, icon: Icon, disabled, reason, selected, onSelect }) => (
        <button
          key={id}
          type="button"
          role="option"
          aria-selected={Boolean(selected)}
          disabled={disabled}
          onClick={onSelect}
        >
          <span className="keeco-composer-add-icon">
            <Icon aria-hidden />
          </span>
          <span className="keeco-composer-add-label">
            <span>{label}</span>
            {reason ? <small>{reason}</small> : null}
          </span>
          {selected ? <Check className="keeco-composer-add-check" aria-hidden /> : null}
        </button>
      ))}
    </div>
  );
}
