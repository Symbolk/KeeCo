import { useState } from 'react';

/** Keep explicit reading choices across navigation and reloads in the same tab. */
export function useSessionDisclosure(key: string, defaultOpen: boolean) {
  const [choice, setChoice] = useState<{ key: string; open: boolean }>();
  const storageKey = 'keeco.session.disclosure.' + key;
  let open = defaultOpen;
  if (choice?.key === key) open = choice.open;
  else {
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved !== null) open = saved === 'open';
    } catch {
      // Storage can be unavailable in an embedded browser.
    }
  }
  function change(next: boolean) {
    setChoice({ key, open: next });
    try {
      window.sessionStorage.setItem(storageKey, next ? 'open' : 'closed');
    } catch {
      // The current view still respects the reader's choice.
    }
  }
  return [open, change] as const;
}
