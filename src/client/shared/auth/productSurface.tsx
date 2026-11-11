import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { ReactNode } from 'react';
import { useContext, useEffect } from 'react';
import { Button } from '@keeco/components/basic';
import { useAuthChallenge } from './AuthChallenge';
import { AuthContext } from './AuthContext';
import { readNativeBridgeCarrier } from '@keeco/contracts/mobile-native-bridge';
import { readHostBridge } from '../host/hostBridge';

function isMobileBrowser() {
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

function ManagementSignIn() {
  const { requestLogin } = useAuthChallenge();
  useEffect(() => requestLogin('manual'), [requestLogin]);
  return (
    <ContentState
      layout="fill"
      title={interfaceCopy('登录')}
      actions={
        <Button variant="solid" onClick={() => requestLogin('manual')}>
          {interfaceCopy('登录')}
        </Button>
      }
    />
  );
}

export function ManagementSurfaceBoundary({ children }: { children: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  if (auth?.status === 'loading') return null;
  if (
    auth?.status === 'unauthenticated' &&
    !readHostBridge() &&
    !readNativeBridgeCarrier(globalThis) &&
    !isMobileBrowser()
  )
    return <ManagementSignIn />;
  if (!hasManagementSurface(auth?.user))
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('当前入口不可用。')}
        actions={<a href="/">{interfaceCopy('返回首页')}</a>}
      />
    );
  return children;
}
