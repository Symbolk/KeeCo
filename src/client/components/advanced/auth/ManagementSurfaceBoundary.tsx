import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { ReactNode } from 'react';
import { useContext, useEffect } from 'react';
import { Button } from '@keeco/components/basic/index';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { AuthContext } from '@keeco/shared/auth/AuthContext';
import { readNativeBridgeCarrier } from '@keeco/contracts/mobile-native-bridge';
import { readHostBridge } from '@keeco/shared/host/hostBridge';
import { isMobileBrowser, hasManagementSurface } from '@keeco/shared/auth/managementSurface';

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
