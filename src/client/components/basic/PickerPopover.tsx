import { Popover, type PopoverProps } from 'antd';
import type { ComponentPropsWithoutRef } from 'react';
import './PickerPopover.css';

/** Compact searchable menus share their surface and responsive capacity. */
export function PickerPopover({
  overlaySize = 'compact',
  ...props
}: Omit<PopoverProps, 'styles' | 'classNames' | 'overlayStyle' | 'overlayInnerStyle'> & {
  overlaySize?: 'compact' | 'standard' | 'wide';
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

export function PickerPopoverDialog({
  onDismiss,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'role' | 'onKeyDown'> & { onDismiss: () => void }) {
  return (
    <div
      {...props}
      role="dialog"
      aria-modal="false"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
        }
      }}
    />
  );
}
