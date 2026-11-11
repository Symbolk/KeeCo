import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useContext } from 'react';
import { AuthContext } from '@keeco/shared/auth/AuthContext';
import { readNativeBridgeCarrier } from '@keeco/contracts/mobile-native-bridge';
import { readHostBridge } from '@keeco/shared/host/hostBridge';

export function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false;
  const hints = (
    navigator as Navigator & { userAgentData?: { mobile?: boolean; platform?: string } }
  ).userAgentData;
  // iPadOS can advertise a Mac even when requesting a desktop site.
  return (
    hints?.mobile === true ||
    /android|ios|ipados/i.test(hints?.platform ?? '') ||
    /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform))
  );
}

/** Presentation boundary only. Resource permissions and server authorization
 * remain mandatory. Neither roles nor persisted menu preferences select it. */
export function hasManagementSurface(
  user:
    | { kind?: string; productSurface?: 'application' | 'web'; managementAvailable?: boolean }
    | null
    | undefined,
  nativeHost = readHostBridge() !== null || readNativeBridgeCarrier(globalThis) !== null
): boolean {
  return (
    !nativeHost &&
    !isMobileBrowser() &&
    (user?.productSurface === 'web' ||
      (user?.kind === 'local-owner' && user.managementAvailable === true))
  );
}

export function useManagementSurface(): boolean {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  return hasManagementSurface(auth?.user);
}
