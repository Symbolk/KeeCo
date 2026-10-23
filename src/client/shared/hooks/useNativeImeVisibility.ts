import { useEffect, useState } from 'react';
import {
  createMobileNativeBridge,
  isMobileNativeImeVisibilityEvent,
  readNativeBridgeCarrier
} from '@keeco/contracts/mobile-native-bridge';

/**
 * Native IME evidence (mobile native-bridge v1.4 push `ime.visibility`).
 *
 * A host that owns a real keyboard reports its insets-derived visibility as
 * a typed push — a snapshot when the channel is earned and one event per
 * transition — so keyboard state survives rotation and focus transfer, the
 * two cases a viewport heuristic cannot decide. Returns:
 *
 *  - `undefined` — no native evidence yet (every browser/desktop context,
 *    or a host that does not report IME state): callers keep their browser
 *    heuristic honestly, nothing is guessed here;
 *  - `true` / `false` — the host's CURRENT authoritative keyboard state.
 *
 * Remount while the IME is ALREADY open: the initial snapshot push usually
 * happens during auth bootstrap, BEFORE this hook exists, so subscribing
 * alone would miss it. After the listener is registered the hook therefore
 * issues ONE read-only `host.describe` request — the Android host re-emits
 * the CURRENT IME snapshot on every verified main-frame message — so a
 * remounted consumer learns the present state without waiting for another
 * transition. The request is best-effort: a host without IME evidence, an
 * older iOS build, or a failed request simply leaves `undefined` (never a
 * startup failure).
 *
 * Deliberately finite: this is one observed fact, not a capability claim, a
 * navigation API or a generic event port. The subscription lives exactly as
 * long as the caller's mount (ONE carrier listener, stopped on unmount).
 */
export function useNativeImeVisibility(): boolean | undefined {
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    const carrier = readNativeBridgeCarrier(globalThis);
    if (carrier === null || typeof carrier.onEvent !== 'function') return;
    const stop = carrier.onEvent((event) => {
      if (isMobileNativeImeVisibilityEvent(event)) setOpen(event.open);
    });
    // Current-state fetch AFTER the listener is registered (ordering
    // matters: the snapshot push the request provokes must find this
    // listener in place). Read-only, best-effort, settled or not the hook
    // never blocks startup.
    const bridge = createMobileNativeBridge({ carrier });
    void bridge.request('host.describe', null, { timeoutMs: 2000 }).catch(() => undefined);
    return () => {
      if (typeof stop === 'function') stop();
    };
  }, []);
  return open;
}
