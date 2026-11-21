import { useEffect, useRef, useState } from 'react';
import { Button, Radio } from '@keeco/components/basic';
import { AlignVerticalSpaceAround, ChevronDown } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** Compact trigger shared by the professional paragraph menu and the compact toolbar. */
export function OfficePptLineSpacing({
  value,
  mixed,
  disabled,
  disabledReason,
  onChange
}: {
  /** Line spacing as a multiple of a single line; 1 is PowerPoint's default. */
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
  // Imported exact-point spacing (a:spcPts) reads back as a ratio the presets
  // may not contain; show it rounded instead of hiding it behind a fake check.
  const current = mixed
    ? interfaceCopy('混合格式')
    : `${Math.round(value * 100) / 100} ${interfaceCopy('倍')}`;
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
          data-control="paragraph-line-spacing"
          aria-label={interfaceCopy('行间距')}
          aria-expanded={expanded}
          title={disabledReason ?? interfaceCopy('当前行间距：{{value}}', { value: current })}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        >
          <AlignVerticalSpaceAround size={14} />
          <ChevronDown size={10} />
        </Button>
      )}
    >
      <div
        className="office-ppt-line-spacing"
        ref={(node) => {
          if (open && node)
            (
              node.querySelector<HTMLInputElement>('input:checked') ??
              node.querySelector<HTMLInputElement>('input')
            )?.focus();
        }}
      >
        <span className="office-ppt-line-spacing-current">
          {interfaceCopy('当前行间距：{{value}}', { value: current })}
        </span>
        <Radio.Group
          className="office-ppt-line-spacing-options"
          aria-label={interfaceCopy('行间距（倍）')}
          value={mixed ? undefined : value}
          disabled={disabled}
          onChange={(event) => {
            onChange(Number(event.target.value));
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <Radio value={1}>{interfaceCopy('标准')} (1.0)</Radio>
          <Radio value={1.5}>1.5</Radio>
          <Radio value={2}>2.0</Radio>
          <Radio value={2.5}>2.5</Radio>
          <Radio value={3}>3.0</Radio>
        </Radio.Group>
      </div>
    </OfficeToolbarPopover>
  );
}
