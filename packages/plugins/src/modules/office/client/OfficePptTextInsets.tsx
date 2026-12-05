import { useEffect, useRef, useState } from 'react';
import { Button, Radio } from '@keeco/components/basic';
import { Frame } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

type TextInsets = 'none' | 'narrow' | 'wide';

/** Text-body inset preset for a shape (a:bodyPr lIns/tIns/rIns/bIns). */
export function OfficePptTextInsets({
  value,
  disabled,
  onChange
}: {
  value?: TextInsets;
  disabled: boolean;
  onChange: (value: TextInsets) => void;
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
          data-control="text-insets"
          aria-label={interfaceCopy('文本边距')}
          aria-expanded={expanded}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Frame size={14} />
        </Button>
      )}
    >
      <Radio.Group
        className="office-ppt-text-insets"
        aria-label={interfaceCopy('文本边距选项')}
        value={value ?? 'narrow'}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value as TextInsets);
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <Radio value="none">{interfaceCopy('无边距')}</Radio>
        <Radio value="narrow">{interfaceCopy('窄边距')}</Radio>
        <Radio value="wide">{interfaceCopy('宽边距')}</Radio>
      </Radio.Group>
    </OfficeToolbarPopover>
  );
}
