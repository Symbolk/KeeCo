/** A plugin's row in the timeline: its tag, how it stands in the run, and its facts.
 * What it depends on and what it registered is a hover away, not on the row. */
import { PickerPopover, PickerPopoverDialog } from '@keeco/components/basic/PickerPopover';
import { useRef, useState } from 'react';
import {
  PluginFacts,
  PluginStateBadge,
  PluginDetails,
  SessionPluginTag,
  pluginSpokenLabel
} from './PluginTags';
import type { SessionPluginRow } from './pluginSessionModel';

export function PluginProcessRow({ row }: { row: SessionPluginRow }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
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
        trigger="hover"
        mouseEnterDelay={0.25}
        mouseLeaveDelay={0.2}
        destroyOnHidden
        content={
          <PickerPopoverDialog
            className="sess-plugin-detail-dialog"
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
        <span
          ref={trigger}
          tabIndex={0}
          aria-label={pluginSpokenLabel(row)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        >
          <SessionPluginTag name={row.name} product={row.product} />
        </span>
      </PickerPopover>
      <PluginStateBadge row={row} />
      <PluginFacts row={row} />
    </div>
  );
}
