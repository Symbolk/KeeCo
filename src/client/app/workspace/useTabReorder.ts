import { useEffect, useRef, useState, type RefObject, type PointerEvent } from 'react';

/** Pointer capture keeps sorting usable in a narrow, horizontally scrolling strip. */
export function useTabReorder(
  list: RefObject<HTMLDivElement | null>,
  onReorder?: (key: string, target: string, after: boolean) => void
) {
  const drag = useRef<{ key: string; startX: number; x: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const frame = useRef(0);
  const target = useRef<{ key: string; after: boolean } | null>(null);
  const [indicator, setIndicator] = useState<{ key: string; after: boolean } | null>(null);
  const locate = () => {
    const host = list.current;
    const current = drag.current;
    if (!host || !current) return;
    const items = [...host.querySelectorAll<HTMLElement>('[data-tab-key]')];
    const element =
      items.find((item) => current.x < item.getBoundingClientRect().right) ?? items.at(-1);
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const next = { key: element.dataset.tabKey!, after: current.x > rect.left + rect.width / 2 };
    target.current = next;
    setIndicator((old) => (old?.key === next.key && old.after === next.after ? old : next));
  };
  const tick = () => {
    const host = list.current;
    const current = drag.current;
    if (!host || !current?.moved) return;
    const rect = host.getBoundingClientRect();
    const speed = current.x < rect.left + 32 ? -9 : current.x > rect.right - 32 ? 9 : 0;
    if (speed) {
      host.scrollLeft += speed;
      locate();
    }
    frame.current = requestAnimationFrame(tick);
  };
  const finish = (commit: boolean) => {
    cancelAnimationFrame(frame.current);
    const current = drag.current;
    const destination = target.current;
    drag.current = null;
    target.current = null;
    setIndicator(null);
    if (commit && current?.moved && destination)
      onReorder?.(current.key, destination.key, destination.after);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return {
    indicator,
    suppressClick,
    handlers: (key: string) => ({
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        suppressClick.current = false;
        if (
          !onReorder ||
          event.button !== 0 ||
          !(event.target as HTMLElement).closest('[role="tab"]')
        )
          return;
        drag.current = { key, startX: event.clientX, x: event.clientX, moved: false };
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current) return;
        if (event.buttons === 0) {
          finish(false);
          return;
        }
        current.x = event.clientX;
        if (!current.moved && Math.abs(current.x - current.startX) < 5) return;
        event.preventDefault();
        if (!current.moved) {
          current.moved = true;
          suppressClick.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          frame.current = requestAnimationFrame(tick);
        }
        locate();
      },
      onPointerUp: () => finish(true),
      onPointerCancel: () => finish(false),
      onLostPointerCapture: () => finish(false)
    })
  };
}
