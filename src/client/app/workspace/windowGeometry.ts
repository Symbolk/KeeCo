export interface WindowRect {
  left: number;
  top: number;
  width: number;
  height: number;
}
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Reposition retained desktop windows after a display/viewport change. */
export function fitWindow(
  rect: WindowRect,
  viewport: { width: number; height: number }
): WindowRect {
  const width = Math.min(rect.width, viewport.width);
  const height = Math.min(rect.height, viewport.height);
  return {
    left: Math.max(0, Math.min(rect.left, viewport.width - width)),
    top: Math.max(0, Math.min(rect.top, viewport.height - height)),
    width,
    height
  };
}

export function resizeWindow(
  start: WindowRect,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  viewport: { width: number; height: number }
): WindowRect {
  const right = Math.min(viewport.width, start.left + start.width);
  const bottom = Math.min(viewport.height, start.top + start.height);
  const minWidth = Math.min(480, right);
  const minHeight = Math.min(280, bottom);
  const left = edge.includes('w')
    ? Math.max(0, Math.min(right - minWidth, start.left + dx))
    : start.left;
  const top = edge.includes('n')
    ? Math.max(0, Math.min(bottom - minHeight, start.top + dy))
    : start.top;
  const nextRight = edge.includes('e')
    ? Math.min(viewport.width, Math.max(left + Math.min(480, viewport.width - left), right + dx))
    : right;
  const nextBottom = edge.includes('s')
    ? Math.min(viewport.height, Math.max(top + Math.min(280, viewport.height - top), bottom + dy))
    : bottom;
  return { left, top, width: nextRight - left, height: nextBottom - top };
}
