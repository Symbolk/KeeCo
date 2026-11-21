import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useId } from 'react';

/** WPS-style task tabs expose only the commands this editor implements. */
export function OfficeRibbon({
  tabs,
  value,
  onChange,
  label
}: {
  tabs: string[];
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  useInterfaceLanguage();
  const id = useId();
  return (
    <div className="office-ribbon-tabs tm-option-switch" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <ControlButton
          key={tab}
          id={`${id}-${index}`}
          htmlType="button"
          role="tab"
          aria-selected={value === tab}
          tabIndex={value === tab ? 0 : -1}
          onClick={() => onChange(tab)}
          onKeyDown={(event) => {
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : event.key === 'ArrowRight'
                    ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft'
                      ? (index + tabs.length - 1) % tabs.length
                      : undefined;
            if (next === undefined) return;
            event.preventDefault();
            onChange(tabs[next]);
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }}
        >
          {interfaceCopy(tab)}
        </ControlButton>
      ))}
    </div>
  );
}
