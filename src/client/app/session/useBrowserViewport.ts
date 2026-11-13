import { useEffect, type RefObject } from 'react';
import { BROWSER_FRAME_MAX_EDGE_PX, type BrowserViewport } from '@keeco/contracts/interaction';
import { interactionsApi } from '@keeco/shared/api/interactions';

/** Only the active controller may change the page's layout. */
export function useBrowserViewport(
  surface: RefObject<HTMLDivElement | null>,
  resourceId: string,
  controllerToken: string | null,
  enabled: boolean,
  onError: (message: string) => void
) {
  useEffect(() => {
    const element = surface.current;
    if (!enabled || !controllerToken || !element || typeof ResizeObserver === 'undefined') return;
    let cancelled = false;
    let pending: BrowserViewport | undefined;
    let last = '';
    let sending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = async () => {
      if (cancelled || sending || !pending) return;
      const viewport = pending;
      pending = undefined;
      const key = JSON.stringify(viewport);
      if (last === key) return;
      sending = true;
      try {
        await interactionsApi.resizeViewport(resourceId, viewport, controllerToken);
        last = key;
      } catch (cause) {
        if (!cancelled) onError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        sending = false;
        if (!cancelled && pending) void flush();
      }
    };
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      // Hidden tabs must never resize the shared browser to a zero-sized page.
      if (width < 1 || height < 1) {
        clearTimeout(timer);
        pending = undefined;
        return;
      }
      pending = {
        width: Math.min(BROWSER_FRAME_MAX_EDGE_PX, Math.round(width)),
        height: Math.min(BROWSER_FRAME_MAX_EDGE_PX, Math.round(height)),
        deviceScaleFactor: Math.max(1, Math.min(3, window.devicePixelRatio || 1))
      };
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), 150);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [surface, resourceId, controllerToken, enabled, onError]);
}
