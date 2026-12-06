import { useEffect, useRef, useState } from 'react';
import { Button, Radio } from '@keeco/components/basic';
import { AlignVerticalJustifyCenter } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

type TextAnchor = 'top' | 'center' | 'bottom';

/** Vertical anchor of a shape's text body, shared by the paragraph menu and the
 * compact toolbar. Absent value means the body keeps the package default. */
export function OfficePptTextAnchor({
  value,
  disabled,
  onChange
}: {
  value?: TextAnchor;
  disabled: boolean;
  onChange: (value: TextAnchor) => void;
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
          data-control="paragraph-text-anchor"
          aria-label={interfaceCopy('垂直对齐')}
          aria-expanded={expanded}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        >
          <AlignVerticalJustifyCenter size={14} />
        </Button>
      )}
    >
      <Radio.Group
        className="office-ppt-text-anchor"
        aria-label={interfaceCopy('垂直对齐选项')}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value as TextAnchor);
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <Radio value="top">{interfaceCopy('顶端对齐')}</Radio>
        <Radio value="center">{interfaceCopy('居中对齐')}</Radio>
        <Radio value="bottom">{interfaceCopy('底端对齐')}</Radio>
      </Radio.Group>
    </OfficeToolbarPopover>
  );
}
