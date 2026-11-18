import { useCallback, useEffect, useRef, useState } from 'react';

export type OverflowEdges = { overflow: boolean; start: boolean; end: boolean };

/** Wheel-to-horizontal scrolling plus live start/end edges for an overflowing
 *  row. Shared by the editor tab list and merged status rows so every
 *  sideways-scrolling strip behaves identically. */
export function useOverflowScroll<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState<OverflowEdges>({
    overflow: false,
    start: false,
    end: false
  });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const scroll = (event: WheelEvent) => {
      // Preserve browser zoom and native horizontal trackpad gestures. A mouse
      // wheel browses overflowed items without moving the content underneath.
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        element.scrollWidth <= element.clientWidth + 1
      )
        return;
      event.preventDefault();
      const unit =
        event.deltaMode === 1
          ? parseFloat(getComputedStyle(element).lineHeight) || 16
          : event.deltaMode === 2
            ? element.clientWidth
            : 1;
      element.scrollLeft = Math.max(
        0,
        Math.min(
          element.scrollWidth - element.clientWidth,
          element.scrollLeft + event.deltaY * unit
        )
      );
    };
    element.addEventListener('wheel', scroll, { passive: false });
    return () => element.removeEventListener('wheel', scroll);
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Arrows mirror the live scroll edges: rendered once the content
    // overflows, then hidden per side so the strip geometry stays stable
    // while scrolling.
    const update = () => {
      const max = element.scrollWidth - element.clientWidth;
      const next = {
        overflow: max > 1,
        start: element.scrollLeft > 1,
        end: element.scrollLeft < max - 1
      };
      setEdges((previous) =>
        previous.overflow === next.overflow &&
        previous.start === next.start &&
        previous.end === next.end
          ? previous
          : next
      );
    };
    update();
    element.addEventListener('scroll', update, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    resize?.observe(element);
    const mutations = new MutationObserver(update);
    mutations.observe(element, { childList: true });
    return () => {
      element.removeEventListener('scroll', update);
      resize?.disconnect();
      mutations.disconnect();
    };
  }, []);
  const nudge = useCallback((direction: -1 | 1) => {
    const element = ref.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(96, Math.round(element.clientWidth * 0.75)),
      behavior: 'smooth'
    });
  }, []);
  return { ref, edges, nudge };
}
