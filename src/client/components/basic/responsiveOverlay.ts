import { Grid } from 'antd';

/**
 * Keeps overlays proportional on desktop and usable at narrow viewports.
 * Callers choose only a viewport ratio; pixel-based overlay widths are not supported.
 */
export function useResponsiveDrawerWidth(desktopWidth = '50vw') {
  const screens = Grid.useBreakpoint();
  return screens.lg ? desktopWidth : '100vw';
}

export function useResponsiveModalWidth(desktopWidth = '60vw') {
  const screens = Grid.useBreakpoint();
  return screens.lg ? desktopWidth : '96vw';
}
