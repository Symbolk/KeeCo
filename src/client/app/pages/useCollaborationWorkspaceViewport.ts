import { useLayoutEffect, useRef, useState } from 'react';

/** Read the same container-query mode that lays out the workspace. */
export function useCollaborationWorkspaceViewport(active: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      setCompact(
        getComputedStyle(node).getPropertyValue('--collaboration-workspace-compact').trim() === '1'
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active]);

  return { ref, compact };
}
