import { useEffect } from 'react';

/** Mobile keyboards resize the visual viewport, not necessarily 100dvh. */
export function useMobileViewport(mobile: boolean) {
  useEffect(() => {
    if (!mobile || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const properties = [
      '--mobile-viewport-height',
      '--mobile-keyboard-inset',
      '--mobile-viewport-top'
    ];
    const previous = properties.map((name) => root.style.getPropertyValue(name));
    const update = () => {
      if (viewport.height <= 0 || viewport.scale <= 0) return;
      // Normalize zoom out of layout sizing. Ignoring every scaled sample left
      // the app stuck at keyboard-open height after iOS focus zoom persisted.
      // Pinch panning remains browser-owned; it must not become a keyboard inset.
      const height = Math.min(window.innerHeight, viewport.height * viewport.scale);
      const top = Math.abs(viewport.scale - 1) < 0.01 ? Math.max(0, viewport.offsetTop) : 0;
      root.style.setProperty('--mobile-viewport-height', `${height}px`);
      root.style.setProperty('--mobile-viewport-top', `${top}px`);
      root.style.setProperty(
        '--mobile-keyboard-inset',
        `${Math.max(0, window.innerHeight - height - top)}px`
      );
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      properties.forEach((name, index) => {
        if (previous[index]) root.style.setProperty(name, previous[index]);
        else root.style.removeProperty(name);
      });
    };
  }, [mobile]);
}
