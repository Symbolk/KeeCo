import { Popover, type PopoverProps } from 'antd';
import './PickerPopover.css';

/** Compact searchable menus share their surface and responsive capacity. */
export function PickerPopover({
  overlaySize = 'compact',
  ...props
}: Omit<PopoverProps, 'styles' | 'classNames' | 'overlayStyle' | 'overlayInnerStyle'> & {
  overlaySize?: 'compact' | 'standard';
}) {
  return (
    <Popover
      {...props}
      arrow={false}
      align={{
        ...props.align,
        overflow: { adjustX: true, adjustY: true, shiftX: true, ...props.align?.overflow }
      }}
      classNames={{
        root: 'keeco-picker-popover-root',
        container: `keeco-picker-popover keeco-picker-popover-${overlaySize}`
      }}
    />
  );
}
