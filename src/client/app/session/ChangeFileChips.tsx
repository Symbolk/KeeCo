/** File names listed in a change-only group header: as many as fit, then +N. */
import { useLayoutEffect, useRef, useState } from 'react';
import { Tooltip } from '@keeco/components/basic';
import type { ChangedFile } from './processStatistics';
import './changeFileChips.css';

const GAP = 8;
/** Room for the header's disclosure arrow and its gap. */
const ARROW = 24;

export function ChangeFileChips({ files }: { files: readonly ChangedFile[] }) {
  const listRef = useRef<HTMLSpanElement>(null);
  const chipRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const overflowRef = useRef<HTMLSpanElement>(null);
  const latest = useRef(files);
  latest.current = files;
  const key = files.map((file) => file.path).join('\n');
  const [visible, setVisible] = useState(files.length);
  useLayoutEffect(() => {
    if (latest.current.length === 1) return;
    const list = listRef.current;
    const boundary = list?.closest<HTMLElement>('[data-step-process]');
    if (!list || !boundary || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rows = latest.current;
      // Measure against the whole header's right edge; a shrinking list would hide more and more.
      const available = Math.max(
        0,
        boundary.getBoundingClientRect().right - list.getBoundingClientRect().left - ARROW
      );
      const widths = rows.map((_, index) => chipRefs.current[index]?.offsetWidth ?? 0);
      const total =
        widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * GAP;
      let count = rows.length;
      if (total > available) {
        count = 0;
        let width = 0;
        for (const chipWidth of widths) {
          const next = width + chipWidth;
          if (next + (count + 1) * GAP + (overflowRef.current?.offsetWidth ?? 0) > available) break;
          width = next;
          count++;
        }
      }
      setVisible((previous) => (previous === count ? previous : count));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(boundary);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [key]);
  const single = files.length === 1;
  const shown = single ? 1 : Math.min(visible, files.length);
  return (
    <span className="sess-change-files" data-single={single || undefined} ref={listRef}>
      {files.map((file, index) => (
        <span
          key={file.targetId ? `resource:${file.targetId}` : file.path}
          ref={(element) => {
            chipRefs.current[index] = element;
          }}
          className={
            index < shown ? 'sess-change-file' : 'sess-change-file sess-change-file-hidden'
          }
          aria-hidden={index >= shown || undefined}
        >
          <Tooltip title={file.path} mouseEnterDelay={0.35}>
            <span className="sess-change-file-name">{file.name}</span>
          </Tooltip>
        </span>
      ))}
      {shown < files.length ? (
        <span className="sess-change-more" aria-hidden>
          +{files.length - shown}
        </span>
      ) : null}
      <span ref={overflowRef} className="sess-change-file sess-change-file-hidden" aria-hidden>
        +{files.length}
      </span>
    </span>
  );
}
