import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Move a mounted editor between responsive shells without discarding its draft. */
export function useRetainedPortal() {
  const [container] = useState(() => {
    const node = document.createElement('div');
    node.style.display = 'contents';
    return node;
  });
  const mount = useCallback(
    (node: HTMLDivElement | null) => {
      if (node && container.parentNode !== node) node.append(container);
    },
    [container]
  );
  return { mount, render: (children: ReactNode) => createPortal(children, container) };
}
