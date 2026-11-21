import { useEffect, useRef, useState } from 'react';
import { Button, Radio } from '@keeco/components/basic';
import { AlignHorizontalSpaceAround, ChevronDown } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** Compact trigger shared by the expanded toolbar and its overflow menu. */
export function OfficePptCharacterSpacing({
  value,
  mixed,
  disabled,
  disabledReason,
  onChange
}: {
  value: number;
  mixed: boolean;
  disabled: boolean;
  disabledReason?: string;
  onChange: (value: number) => void;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const current = mixed ? interfaceCopy('混合格式') : `${value} pt`;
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
          data-control="font-character-spacing"
          aria-label={interfaceCopy('字符间距')}
          aria-expanded={expanded}
          title={disabledReason ?? interfaceCopy('当前字符间距：{{value}}', { value: current })}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        >
          <AlignHorizontalSpaceAround size={14} />
          <ChevronDown size={10} />
        </Button>
      )}
    >
      <div
        className="office-ppt-character-spacing"
        ref={(node) => {
          if (open && node)
            (
              node.querySelector<HTMLInputElement>('input:checked') ??
              node.querySelector<HTMLInputElement>('input')
            )?.focus();
        }}
      >
        <span className="office-ppt-character-spacing-current">
          {interfaceCopy('当前字符间距：{{value}}', { value: current })}
        </span>
        <Radio.Group
          className="office-ppt-character-spacing-options"
          aria-label={interfaceCopy('字符间距（磅）')}
          value={mixed ? undefined : value}
          disabled={disabled}
          onChange={(event) => {
            onChange(Number(event.target.value));
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <Radio value={-3}>{interfaceCopy('很紧')} (-3 pt)</Radio>
          <Radio value={-1.5}>{interfaceCopy('紧')} (-1.5 pt)</Radio>
          <Radio value={0}>{interfaceCopy('标准')} (0 pt)</Radio>
          <Radio value={1.5}>{interfaceCopy('松')} (+1.5 pt)</Radio>
          <Radio value={3}>{interfaceCopy('很松')} (+3 pt)</Radio>
        </Radio.Group>
      </div>
    </OfficeToolbarPopover>
  );
}
