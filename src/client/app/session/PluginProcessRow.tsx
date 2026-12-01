import { Button } from '@keeco/components/basic';
/** A plugin's execution record, including its dependencies and lifecycle details. */
import { PickerPopover, PickerPopoverDialog } from '@keeco/components/basic/PickerPopover';
import { useId, useRef, useState } from 'react';
import { PluginStateBadge, PluginDetails, SessionPluginTag, pluginSpokenLabel } from './PluginTags';
import type { SessionPluginRow } from './pluginSessionModel';

export function PluginProcessRow({ row }: { row: SessionPluginRow }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  return (
    <div
      className="sess-plugin-row"
      role="group"
      aria-label={pluginSpokenLabel(row)}
      data-plugin-standing={row.standing}
    >
      <PickerPopover
        open={open}
        onOpenChange={setOpen}
        placement="topLeft"
        trigger="click"
        destroyOnHidden
        content={
          <PickerPopoverDialog
            id={detailId}
            className="sess-plugin-dialog"
            aria-label={pluginSpokenLabel(row)}
            onDismiss={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
          >
            <PluginDetails row={row} />
          </PickerPopoverDialog>
        }
      >
        <Button
          type="text"
          inline
          ref={trigger}
          className="sess-plugin-trigger"
          aria-label={pluginSpokenLabel(row)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? detailId : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        >
          <SessionPluginTag name={row.name} product={row.product} catalogKind={row.catalogKind} />
          <PluginStateBadge row={row} />
        </Button>
      </PickerPopover>
    </div>
  );
}
