import { useEffect, useRef, useState } from 'react';
import { Button, Radio } from '@keeco/components/basic';
import { Minus } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** Outline dash presets exposed by the toolbar. 'solid' clears any dash. */
const DASH_OPTIONS = [
  ['solid', '实线'],
  ['dash', '虚线'],
  ['dot', '点线'],
  ['sysDash', '短划线'],
  ['sysDot', '短点线'],
  ['lgDash', '长划线'],
  ['lgDashDot', '长划点线']
] as const;

export function OfficePptLineDash({
  value,
  disabled,
  onChange
}: {
  value?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <OfficeToolbarPopover
      placement="bottomLeft"
      open={open && !disabled}
      onOpenChange={(next) => setOpen(!disabled && next)}
      trigger={(expanded) => (
        <Button
          ref={trigger}
          type="text"
          htmlType="button"
          data-control="outline-dash"
          aria-label={interfaceCopy('边框线型')}
          aria-expanded={expanded}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Minus size={14} />
        </Button>
      )}
    >
      <Radio.Group
        className="office-ppt-line-dash"
        aria-label={interfaceCopy('边框线型选项')}
        value={value ?? 'solid'}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value as string);
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        {DASH_OPTIONS.map(([key, label]) => (
          <Radio key={key} value={key}>
            {interfaceCopy(label)}
          </Radio>
        ))}
      </Radio.Group>
    </OfficeToolbarPopover>
  );
}
