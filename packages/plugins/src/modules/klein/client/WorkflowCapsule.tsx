import { useId, useRef, useState, type ReactNode } from 'react';
import { ListTree, X } from 'lucide-react';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { type CardNode } from './workflowCardModel';
import { Button } from '@keeco/components/basic';
import { PickerPopover, PickerPopoverDialog } from '@keeco/components/basic/PickerPopover';

/** The same outlined capsule and anchored detail surface as the Session plan. */
export default function WorkflowCapsule({
  title,
  status,
  tone,
  nodes = [],
  children
}: {
  title: string;
  status: string;
  tone?: string;
  nodes?: readonly CardNode[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <PickerPopover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="topLeft"
      overlaySize="standard"
      destroyOnHidden
      afterOpenChange={(visible) => {
        if (visible && keyboard.current) dialog.current?.focus();
        keyboard.current = false;
      }}
      content={
        <PickerPopoverDialog
          id={id}
          className="sess-workflow-popover"
          aria-label={title}
          onDismiss={dismiss}
        >
          <div ref={dialog} tabIndex={-1} className="sess-workflow-popover-content">
            <header className="sess-workflow-popover-heading">
              <div className="sess-workflow-heading-text">
                <div className="sess-workflow-heading-title">
                  {title}
                  {nodes.length ? (
                    <span className="sess-workflow-node-count">
                      {nodes.length} {copy('步骤')}
                    </span>
                  ) : null}
                </div>
              </div>
              <Button
                type="text"
                size="small"
                aria-label={copy('关闭')}
                onClick={dismiss}
                icon={<X size={16} />}
              />
            </header>
            <div className="sess-workflow-popover-scroll">{children}</div>
            <footer className="sess-workflow-footer" data-tone={tone}>
              <span className="sess-workflow-status-dot" aria-hidden />
              {status}
            </footer>
          </div>
        </PickerPopoverDialog>
      }
    >
      <Button
        ref={trigger}
        size="small"
        shape="round"
        variant="outlined"
        className="sess-workflow-capsule"
        aria-label={`${title} · ${status}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape') dismiss();
          if (['ArrowDown', 'Enter', ' '].includes(event.key)) {
            event.preventDefault();
            keyboard.current = true;
            if (open) dialog.current?.focus();
            else setOpen(true);
          }
        }}
      >
        <span className="sess-workflow-capsule-content">
          <ListTree aria-hidden size={15} />
          <span>{title}</span>
          <span className="sess-workflow-capsule-status" data-tone={tone}>
            {status}
          </span>
        </span>
      </Button>
    </PickerPopover>
  );
}
