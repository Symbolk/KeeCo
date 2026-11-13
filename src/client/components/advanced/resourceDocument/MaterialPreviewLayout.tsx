import './MaterialPreviewLayout.css';
import { useNativeOverlayBackClaim } from '../../../shared/hooks/useNativeBackIntent';
import { useCompactViewport } from '../../../shared/hooks/useCompactViewport';
import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Keep the list mounted with its filter, loaded pages, focus and reading position. */
export function MaterialPreviewLayout({
  children,
  preview,
  onReturn
}: {
  children: ReactNode;
  preview?: ReactNode;
  onReturn?: () => void;
}) {
  const compact = useCompactViewport();
  const pane = useRef<HTMLElement>(null);
  const position = useRef<{ row: HTMLElement; area: HTMLElement | null; top: number } | null>(null);
  const open = Boolean(preview);
  useNativeOverlayBackClaim(open && compact && Boolean(onReturn), onReturn);
  useLayoutEffect(() => {
    if (open) pane.current?.focus({ preventScroll: true });
    else if (position.current) {
      const { row, area, top } = position.current;
      if (area) area.scrollTop = top;
      if (row.isConnected) row.focus({ preventScroll: true });
      position.current = null;
    }
  }, [open]);
  return (
    <div className="material-preview-layout" data-open={open}>
      <div
        className="material-list"
        onClickCapture={(event) => {
          const row = (event.target as HTMLElement).closest<HTMLElement>(
            '.file-system-entry button,.knowledge-entry-open,.materials-catalog-row,[data-material-entry]'
          );
          if (row) {
            const area = row.closest<HTMLElement>('.file-system-content,.material-list');
            position.current = {
              row,
              area,
              top: open && position.current ? position.current.top : (area?.scrollTop ?? 0)
            };
          }
        }}
      >
        {children}
      </div>
      {open && (
        <section aria-label="预览" className="material-preview" tabIndex={-1} ref={pane}>
          {preview}
        </section>
      )}
    </div>
  );
}
