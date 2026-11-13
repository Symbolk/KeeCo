import { useLayoutEffect, useRef, type RefObject } from 'react';
import { readHostBridge } from '@keeco/shared/host/hostBridge';

/** Only painted surfaces intercept desktop clicks, including after a panel disappears. */
export function useCompanionHitRegions(root: RefObject<HTMLElement | null>) {
  const last = useRef('');
  useLayoutEffect(() => {
    const bridge = readHostBridge();
    const element = root.current;
    if (!bridge?.setCompanionHitRegions || !element) return;
    const surfaces = [...element.querySelectorAll<HTMLElement>('[data-companion-hit-region]')];
    const update = () => {
      const regions = surfaces.flatMap((surface) => {
        if (!surface.getClientRects().length) return [];
        const { x, y, width, height } = surface.getBoundingClientRect();
        return width > 0 && height > 0 ? [{ x, y, width, height }] : [];
      });
      const key = JSON.stringify(regions);
      if (last.current === key) return;
      last.current = key;
      void bridge.setCompanionHitRegions!(regions).catch(() => {
        if (last.current === key) last.current = '';
      });
    };
    update();
    const observer = new ResizeObserver(update);
    surfaces.forEach((surface) => observer.observe(surface));
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  });
  useLayoutEffect(
    () => () => {
      last.current = '';
      void readHostBridge()
        ?.setCompanionHitRegions?.([])
        .catch(() => {});
    },
    []
  );
}
