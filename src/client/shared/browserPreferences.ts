import { useContext, useMemo, useSyncExternalStore } from 'react';
import { AuthContext } from './auth/AuthContext';
import type { AddressSearchEngine } from './browserAddress';

export interface BrowserPreferences {
  searchEngine: AddressSearchEngine;
  fullAddress: boolean;
}

const defaults: BrowserPreferences = { searchEngine: 'Google', fullAddress: false };
const changed = 'keeco:browser-preferences';

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parse(raw: string | null): BrowserPreferences {
  try {
    const value = raw ? JSON.parse(raw) : null;
    return {
      searchEngine: value?.searchEngine === 'Bing' ? 'Bing' : 'Google',
      fullAddress: value?.fullAddress === true
    };
  } catch {
    return defaults;
  }
}

export function useBrowserPreferences() {
  const user = useContext(AuthContext)?.user;
  const key =
    'keeco.browser.preferences.v1:' + (user?.accountId ?? user?.ownerId ?? user?.id ?? 'guest');
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null
  );
  const preferences = useMemo(() => parse(raw), [raw]);
  function update(change: Partial<BrowserPreferences>) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...parse(read(key)), ...change }));
      window.dispatchEvent(new Event(changed));
      return true;
    } catch {
      return false;
    }
  }
  return { preferences, update };
}
