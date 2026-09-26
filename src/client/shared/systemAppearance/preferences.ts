import { useSyncExternalStore } from 'react';

export type DesktopStyle = 'windows' | 'macos';
export type MobileStyle = 'android' | 'ios';
export type OsStyle = DesktopStyle | MobileStyle;
export interface DesktopPreferences {
  desktop: 'system' | DesktopStyle;
  mobile: 'system' | MobileStyle;
}

export const desktopPreferencesKey = 'keeco.desktop.appearance.v1';
const changedEvent = 'keeco:desktop-appearance';
let sessionValue: string | undefined;

export function parseDesktopPreferences(value: string | null): DesktopPreferences {
  try {
    const parsed: unknown = JSON.parse(value ?? '{}');
    const input = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    return {
      desktop: input.desktop === 'windows' || input.desktop === 'macos' ? input.desktop : 'system',
      mobile: input.mobile === 'android' || input.mobile === 'ios' ? input.mobile : 'system'
    };
  } catch {
    return { desktop: 'system', mobile: 'system' };
  }
}

export function detectSystemStyle(userAgent: string, platform: string, touchPoints = 0): OsStyle {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent) || (/mac/i.test(platform) && touchPoints > 1))
    return 'ios';
  if (/mac/i.test(platform) || /macintosh/i.test(userAgent)) return 'macos';
  return 'windows';
}

export function resolveDesktopStyle(preferences: DesktopPreferences, system: OsStyle): OsStyle {
  const mobile = system === 'ios' || system === 'android';
  if (mobile)
    return preferences.mobile === 'system'
      ? system === 'ios'
        ? 'ios'
        : 'android'
      : preferences.mobile;
  return preferences.desktop === 'system'
    ? system === 'macos'
      ? 'macos'
      : 'windows'
    : preferences.desktop;
}

function snapshot(): string {
  if (sessionValue !== undefined) return sessionValue;
  try {
    return window.localStorage.getItem(desktopPreferencesKey) ?? '{}';
  } catch {
    return '{}';
  }
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === desktopPreferencesKey || event.key === null) {
      sessionValue = undefined;
      listener();
    }
  };
  window.addEventListener(changedEvent, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(changedEvent, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function setDesktopPreferences(patch: Partial<DesktopPreferences>) {
  const value = JSON.stringify({ ...parseDesktopPreferences(snapshot()), ...patch });
  sessionValue = value;
  try {
    window.localStorage.setItem(desktopPreferencesKey, value);
    sessionValue = undefined;
  } catch {
    /* Session preference remains usable when storage is unavailable. */
  }
  window.dispatchEvent(new Event(changedEvent));
}

function subscribeViewport(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia('(max-width: 767px)');
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

export function useDesktopStyle() {
  const value = useSyncExternalStore(subscribe, snapshot, () => '{}');
  const compact = useSyncExternalStore(
    subscribeViewport,
    () =>
      typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches,
    () => false
  );
  const preferences = parseDesktopPreferences(value);
  const system =
    typeof navigator === 'undefined'
      ? 'windows'
      : detectSystemStyle(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);
  return {
    preferences,
    system,
    compact,
    style: resolveDesktopStyle(preferences, system),
    setPreferences: setDesktopPreferences
  };
}

/** Preserve every existing collaboration deep link and navigation payload. */
export function isDesktopHome(location: {
  pathname: string;
  search: string;
  state?: unknown;
}): boolean {
  return location.pathname === '/' && !location.search && !location.state;
}
