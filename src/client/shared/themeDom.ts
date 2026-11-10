import type { ResolvedThemeMode, ThemeCssVars } from './theme';

export const THEME_CHANGE_EVENT = 'keeco:themechange';

export function applyThemeToDocument(
  cssVars: ThemeCssVars,
  resolvedMode: ResolvedThemeMode,
  targetDocument: Document = document
): () => void {
  const root = targetDocument.documentElement;
  const previousModeClasses = {
    light: root.classList.contains('theme-light'),
    dark: root.classList.contains('theme-dark')
  };
  const previousValues = new Map<string, string>();

  root.classList.toggle('theme-light', resolvedMode === 'light');
  root.classList.toggle('theme-dark', resolvedMode === 'dark');

  for (const [name, value] of Object.entries(cssVars)) {
    previousValues.set(name, root.style.getPropertyValue(name));
    root.style.setProperty(name, value);
  }

  targetDocument.defaultView?.dispatchEvent(new Event(THEME_CHANGE_EVENT));

  return () => {
    root.classList.toggle('theme-light', previousModeClasses.light);
    root.classList.toggle('theme-dark', previousModeClasses.dark);

    for (const [name, previousValue] of previousValues) {
      if (previousValue) root.style.setProperty(name, previousValue);
      else root.style.removeProperty(name);
    }
  };
}

export function resolveThemeStyleRoot(targetDocument: Document = document): Element {
  return targetDocument.querySelector('.app-theme, .self-theme') ?? targetDocument.documentElement;
}
