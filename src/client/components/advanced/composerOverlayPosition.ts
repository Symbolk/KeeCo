import { useLayoutEffect, type RefObject } from 'react';

/** Keep the composer palette and its absolute flyouts inside the visible viewport. */
export function useComposerOverlayPosition(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  anchor?: RefObject<HTMLElement | null>,
  placement: 'cover' | 'above' = 'cover'
) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!open || !element) return;
    let x = 0;
    let y = 0;
    let frame = 0;
    const update = () => {
      if (anchor?.current) {
        const viewport = window.visualViewport;
        const inset =
          parseFloat(getComputedStyle(element).getPropertyValue('--keeco-space-3')) || 12;
        const left = (viewport?.offsetLeft ?? 0) + inset;
        const top = (viewport?.offsetTop ?? 0) + inset;
        const right = left + (viewport?.width ?? window.innerWidth) - inset * 2;
        const bottom = top + (viewport?.height ?? window.innerHeight) - inset * 2;
        const trigger = anchor.current.getBoundingClientRect();
        // + may cover the left of the toolbar; typed @ and / suggestions must
        // remain above the input so users can keep editing their query.
        const edge = Math.max(
          top,
          Math.min(placement === 'above' ? trigger.top - inset : trigger.bottom, bottom)
        );
        element.style.maxHeight = `${Math.max(0, edge - top)}px`;
        element.style.left =
          placement === 'above'
            ? `${left}px`
            : `${Math.max(left, Math.min(trigger.left - inset, right - element.offsetWidth))}px`;
        element.style.right = placement === 'above' ? `${window.innerWidth - right}px` : 'auto';
        element.style.top = `${Math.max(top, edge - element.offsetHeight)}px`;
        element.style.bottom = 'auto';
        element.style.removeProperty('translate');
        return;
      }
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
    if (anchor?.current?.parentElement) observer.observe(anchor.current.parentElement);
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
      if (anchor)
        for (const name of ['left', 'top', 'right', 'bottom', 'max-height'])
          element.style.removeProperty(name);
    };
  }, [ref, open, anchor, placement]);
}
