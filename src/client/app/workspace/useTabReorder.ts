import { useCallback, useEffect, useRef, useState, type RefObject, type PointerEvent } from 'react';

type Reorder = (key: string, target: string, after: boolean) => void;
type Destination = { key: string; after: boolean };
type Drag = {
  key: string;
  pointerId: number;
  source: HTMLDivElement;
  startX: number;
  x: number;
  y: number;
  moved: boolean;
  reorder: Reorder;
};

/** Pointer capture keeps sorting usable in a narrow, horizontally scrolling strip. */
export function useTabReorder(
  list: RefObject<HTMLDivElement | null>,
  onReorder?: Reorder,
  scopeToken?: object,
  visible = true
) {
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const frame = useRef(0);
  const target = useRef<Destination | null>(null);
  const [indicator, setIndicator] = useState<Destination | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const finish = useCallback((commit: boolean) => {
    cancelAnimationFrame(frame.current);
    const current = drag.current;
    const destination = target.current;
    drag.current = null;
    target.current = null;
    setIndicator(null);
    setDraggingKey(null);
    // Clear the transaction before releasing capture, which can emit lostpointercapture.
    if (current?.source.hasPointerCapture?.(current.pointerId))
      current.source.releasePointerCapture(current.pointerId);
    if (commit && current?.moved && destination && current.key !== destination.key)
      current.reorder(current.key, destination.key, destination.after);
  }, []);
  const locate = () => {
    const host = list.current;
    const current = drag.current;
    if (!host || !current) return;
    const bounds = host.getBoundingClientRect();
    const items = [...host.querySelectorAll<HTMLElement>('[data-tab-key]')];
    // Releasing over the conversation or document must not unexpectedly reorder tabs.
    if (
      current.y < bounds.top ||
      current.y > bounds.bottom ||
      !items.some((item) => item.dataset.tabKey === current.key)
    ) {
      target.current = null;
      setIndicator(null);
      return;
    }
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
    const inside = current.y >= rect.top && current.y <= rect.bottom;
    const speed = !inside
      ? 0
      : current.x < rect.left + 32
        ? -9
        : current.x > rect.right - 32
          ? 9
          : 0;
    if (speed) {
      host.scrollLeft = Math.max(
        0,
        Math.min(host.scrollWidth - host.clientWidth, host.scrollLeft + speed)
      );
      locate();
    }
    frame.current = requestAnimationFrame(tick);
  };
  useEffect(() => {
    const cancel = () => finish(false);
    const releaseOutside = (event: globalThis.PointerEvent) => {
      // Before the drag threshold there is no capture. A release elsewhere must
      // still end the pending gesture; tab releases have already committed in React.
      if (drag.current?.pointerId === event.pointerId) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('pointerup', releaseOutside);
    window.addEventListener('pointercancel', releaseOutside);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pointerup', releaseOutside);
      window.removeEventListener('pointercancel', releaseOutside);
      cancel();
    };
  }, [scopeToken, visible, finish]);
  return {
    indicator,
    draggingKey,
    suppressClick,
    handlers: (key: string) => ({
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.isPrimary === false) return;
        finish(false);
        suppressClick.current = false;
        if (
          !visible ||
          !onReorder ||
          event.button !== 0 ||
          !(event.target as HTMLElement).closest('[role="tab"]')
        )
          return;
        drag.current = {
          key,
          pointerId: event.pointerId,
          source: event.currentTarget,
          startX: event.clientX,
          x: event.clientX,
          y: event.clientY,
          moved: false,
          reorder: onReorder
        };
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (event.buttons === 0) {
          finish(false);
          return;
        }
        current.x = event.clientX;
        current.y = event.clientY;
        if (!current.moved && Math.abs(current.x - current.startX) < 5) return;
        event.preventDefault();
        if (!current.moved) {
          current.moved = true;
          suppressClick.current = true;
          setDraggingKey(current.key);
          current.source.setPointerCapture(event.pointerId);
          frame.current = requestAnimationFrame(tick);
        }
        locate();
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        drag.current.x = event.clientX;
        drag.current.y = event.clientY;
        locate();
        finish(true);
      },
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
        if (drag.current?.pointerId === event.pointerId) finish(false);
      },
      onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => {
        if (drag.current?.pointerId === event.pointerId) finish(false);
      }
    })
  };
}
