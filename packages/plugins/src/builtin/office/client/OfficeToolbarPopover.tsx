import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent
} from 'react';
import { Popover } from '@keeco/components/basic';
import { OfficeViewActive } from './officeViewState';

/** A toolbar popup must dismiss with Escape and return focus to its trigger. */
export function OfficeToolbarPopover({
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  placement = 'bottomRight'
}: {
  trigger: (open: boolean) => ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: 'bottomRight' | 'bottomLeft' | 'rightTop' | 'topLeft';
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (value: boolean) => {
    setLocalOpen(value);
    onOpenChange?.(value);
  };
  const active = useContext(OfficeViewActive);
  useEffect(() => {
    if (!active) {
      setLocalOpen(false);
      onOpenChange?.(false);
    }
  }, [active, onOpenChange]);
  const anchor = useRef<HTMLSpanElement>(null);
  const popupId = useId();
  const dismiss = (event: KeyboardEvent) => {
    if (!open || event.key !== 'Escape') return;
    // React portal events also reach ancestor popovers. Only the nearest owner dismisses.
    const owner = (event.target as HTMLElement).closest('[data-office-toolbar-popover]');
    if (owner?.getAttribute('data-office-toolbar-popover') !== popupId) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    anchor.current?.querySelector<HTMLButtonElement>('button')?.focus();
  };
  if (!active) return trigger(false);
  return (
    <span
      className="office-toolbar-popover-anchor"
      ref={anchor}
      onKeyDownCapture={dismiss}
      data-office-toolbar-popover={open ? popupId : undefined}
    >
      <Popover
        trigger="click"
        destroyOnHidden
        placement={placement}
        align={{
          offset: [0, 0],
          overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true }
        }}
        open={open}
        onOpenChange={setOpen}
        content={
          <div onKeyDownCapture={dismiss} data-office-toolbar-popover={popupId}>
            {children}
          </div>
        }
      >
        {trigger(open)}
      </Popover>
    </span>
  );
}
