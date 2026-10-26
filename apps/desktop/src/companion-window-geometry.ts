export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const COMPANION_SMALL = { width: 88, height: 104 };
const clamp = (value: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(value, max)));
/** Work-area coordinates are DIP, including negative coordinates on secondary displays. */
export function companionBounds(
  anchor: { x: number; y: number },
  area: WindowRect,
  expanded: boolean
): WindowRect {
  const width = Math.min(expanded ? 440 : COMPANION_SMALL.width, area.width);
  const height = Math.min(expanded ? 560 : COMPANION_SMALL.height, area.height);
  const right = anchor.x + COMPANION_SMALL.width / 2 >= area.x + area.width / 2;
  return {
    x: clamp(
      right ? anchor.x + COMPANION_SMALL.width - width : anchor.x,
      area.x,
      area.x + area.width - width
    ),
    y: clamp(anchor.y + COMPANION_SMALL.height - height, area.y, area.y + area.height - height),
    width,
    height
  };
}
export function companionAnchor(bounds: WindowRect, area: WindowRect) {
  const right = bounds.x + bounds.width / 2 >= area.x + area.width / 2;
  return {
    x: right ? area.x + area.width - COMPANION_SMALL.width : area.x,
    y: clamp(
      bounds.y + bounds.height - COMPANION_SMALL.height,
      area.y,
      area.y + area.height - COMPANION_SMALL.height
    )
  };
}
