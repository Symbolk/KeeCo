import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { OfficeViewActive } from './officeViewState';

const ToolbarWidth = createContext(800);
const CompactToolbar = createContext(false);
export function useOfficePptCompactToolbar() {
  return useContext(CompactToolbar);
}
export function useOfficePptToolbarWidth() {
  return useContext(ToolbarWidth);
}

/** Group expansion follows the editor pane, independently of the application window. */
export function OfficePptToolbarFrame({
  hidden,
  compact = false,
  container,
  children
}: {
  hidden: boolean;
  compact?: boolean;
  /** Supplied by the document host; undefined keeps standalone editors inline. */
  container?: HTMLElement | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const active = useContext(OfficeViewActive);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = (value: number) => {
      if (value > 0) setWidth(Math.round(value));
    };
    update(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [container, active]);
  const toolbar = (
    <ToolbarWidth.Provider value={width}>
      <CompactToolbar.Provider value={compact}>
        <div
          ref={ref}
          className={`office-ppt-toolbar-shell${hidden ? ' is-hidden' : ''}${compact ? ' is-compact' : ''}`}
        >
          {children}
        </div>
      </CompactToolbar.Provider>
    </ToolbarWidth.Provider>
  );
  return !active || container === null
    ? null
    : container
      ? createPortal(toolbar, container)
      : toolbar;
}

export function OfficePptStandaloneInsert({ children }: { children: ReactNode }) {
  return useOfficePptToolbarWidth() >= 680 ? <>{children}</> : null;
}
