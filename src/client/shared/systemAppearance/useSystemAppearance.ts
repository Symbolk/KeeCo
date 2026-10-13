import { useEffect } from 'react';
import { useDesktopStyle } from './preferences';
import { systemAppearanceTokens } from '@keeco/components/basic/systemAppearanceTheme';
import { useMobileViewport } from './useMobileViewport';
import './systemAppearance.css';

/** Document scope includes portalled menus/dialogs as well as every routed surface. */
export function useSystemAppearance() {
  const appearance = useDesktopStyle();
  useMobileViewport(appearance.style === 'ios' || appearance.style === 'android');
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-system-style');
    const tokens = systemAppearanceTokens[appearance.style];
    const variables = {
      '--system-card-radius': `${tokens.cardRadius}px`,
      '--system-control-radius': `${tokens.controlRadius}px`,
      '--system-popup-radius': `${tokens.popupRadius}px`,
      '--system-item-radius': `${tokens.itemRadius}px`,
      '--system-control-height': `${tokens.controlHeight}px`,
      '--system-card-padding': `${tokens.cardPadding}px`,
      '--system-card-shadow': tokens.shadow,
      '--system-surface-blur': `${tokens.blur}px`,
      '--system-surface-opacity': `${tokens.surfaceOpacity}%`
    };
    const old = new Map(
      Object.keys(variables).map((key) => [key, root.style.getPropertyValue(key)])
    );
    root.setAttribute('data-system-style', appearance.style);
    Object.entries(variables).forEach(([key, value]) => root.style.setProperty(key, value));
    return () => {
      if (previous === null) root.removeAttribute('data-system-style');
      else root.setAttribute('data-system-style', previous);
      old.forEach((value, key) =>
        value ? root.style.setProperty(key, value) : root.style.removeProperty(key)
      );
    };
  }, [appearance.style]);
  return appearance;
}
