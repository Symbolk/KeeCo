import { THEME_CHANGE_EVENT } from '@keeco/shared/themeDom';

export type MessageAppearance = 'light' | 'dark';

export function messageAppearance(): MessageAppearance {
  return document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light';
}

export function subscribeMessageAppearance(onChange: () => void) {
  const notify = () => onChange();
  window.addEventListener(THEME_CHANGE_EVENT, notify);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, notify);
}

export function previewChrome(appearance: MessageAppearance) {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const dark = appearance === 'dark';
  return {
    scheme: appearance,
    text: read('--app-text', dark ? '#E2E8F0' : '#1d2939'),
    background: read('--app-surface', dark ? '#111827' : '#ffffff'),
    soft: read('--app-surface-soft', dark ? 'rgba(30, 41, 59, 0.72)' : '#f8fafc'),
    line: read('--app-border-soft', dark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(15, 23, 42, 0.12)'),
    danger: read('--app-error', dark ? '#F87171' : '#b42318'),
    dangerSoft: dark ? 'rgba(248, 113, 113, 0.16)' : '#fff7ed'
  };
}
