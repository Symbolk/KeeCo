import { useLayoutEffect, type RefObject } from 'react';

/** Keep the composer palette and its absolute flyouts inside the visible viewport. */
export function useComposerOverlayPosition(ref: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!open || !element) return;
    let x = 0;
    let y = 0;
    let frame = 0;
    const update = () => {
      // Narrow layouts expand submenus inline; only their outer palette moves.
      if (getComputedStyle(element).position !== 'absolute') {
        element.style.removeProperty('translate');
        x = y = 0;
        return;
      }
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0) + 12;
      const top = (viewport?.offsetTop ?? 0) + 12;
      const right = left + (viewport?.width ?? window.innerWidth) - 24;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 24;
      const rect = element.getBoundingClientRect();
      const baseLeft = rect.left - x;
      const baseTop = rect.top - y;
      x = Math.max(left, Math.min(baseLeft, right - rect.width)) - baseLeft;
      y = Math.max(top, Math.min(baseTop, bottom - rect.height)) - baseTop;
      element.style.translate = `${x}px ${y}px`;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      element.style.removeProperty('translate');
    };
  }, [ref, open]);
}
