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
      // Let native pinch zoom pan freely instead of reflowing the application.
      if (viewport.scale !== 1 || viewport.height <= 0) return;
      root.style.setProperty('--mobile-viewport-height', `${viewport.height}px`);
      root.style.setProperty('--mobile-viewport-top', `${Math.max(0, viewport.offsetTop)}px`);
      root.style.setProperty(
        '--mobile-keyboard-inset',
        `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`
      );
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      properties.forEach((name, index) => {
        if (previous[index]) root.style.setProperty(name, previous[index]);
        else root.style.removeProperty(name);
      });
    };
  }, [mobile]);
}
