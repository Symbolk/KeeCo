export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const COMPANION_SMALL = { width: 336, height: 156 };
const clamp = (value: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(value, max)));
/** Work-area coordinates are DIP, including negative coordinates on secondary displays. */
export function companionBounds(anchor: { x: number; y: number }, area: WindowRect): WindowRect {
  const width = Math.min(COMPANION_SMALL.width, area.width);
  const height = Math.min(COMPANION_SMALL.height, area.height);
  return {
    x: clamp(anchor.x + COMPANION_SMALL.width - width, area.x, area.x + area.width - width),
    y: clamp(anchor.y + COMPANION_SMALL.height - height, area.y, area.y + area.height - height),
    width,
    height
  };
}
export function companionAnchor(bounds: WindowRect, area: WindowRect) {
  return {
    x: clamp(
      bounds.x + bounds.width - COMPANION_SMALL.width,
      area.x,
      area.x + area.width - COMPANION_SMALL.width
    ),
    y: clamp(
      bounds.y + bounds.height - COMPANION_SMALL.height,
      area.y,
      area.y + area.height - COMPANION_SMALL.height
    )
  };
}
