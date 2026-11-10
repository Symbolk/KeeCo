import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Drawer, type DrawerProps } from '@keeco/components/basic';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './CollaborationWorkspaceSurface.css';

/** Keep the working list visible beside details when the workspace has room. */
export function CollaborationDetailPanel(props: DrawerProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [docked, setDocked] = useState(false);

  useEffect(() => {
    const workspace = anchor.current?.closest('.collaboration-member-workspace');
    if (!workspace || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setDocked(entry.contentRect.width >= 1080));
    observer.observe(workspace);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!docked || !props.open) return;
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [docked, props.open]);

  return (
    <>
      <span ref={anchor} hidden />
      {docked ? (
        props.open ? (
          <aside
            ref={panel}
            className="collaboration-workspace-detail"
            aria-label={props['aria-label']}
            aria-labelledby={props['aria-labelledby']}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape') props.onClose?.(event);
            }}
          >
            <header className="collaboration-workspace-detail-header">
              <strong>{props.title}</strong>
              {props.extra}
              <ControlButton
                htmlType="button"
                aria-label={interfaceCopy('关闭详情')}
                onClick={props.onClose}
              >
                <X size={18} aria-hidden />
              </ControlButton>
            </header>
            <div className="collaboration-workspace-detail-body">{props.children}</div>
          </aside>
        ) : null
      ) : (
        <Drawer {...props} />
      )}
    </>
  );
}
