import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { ReactNode } from 'react';
import { useContext } from 'react';
import { AuthContext } from './AuthContext';
import { readHostBridge } from '../host/hostBridge';

/** Presentation boundary only. Resource permissions and server authorization
 * remain mandatory. Neither roles nor persisted menu preferences select it. */
export function hasManagementSurface(
  user: { productSurface?: 'application' | 'web' } | null | undefined,
  desktopHost = readHostBridge() !== null
): boolean {
  return !desktopHost && user?.productSurface === 'web';
}

export function useManagementSurface(): boolean {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  return hasManagementSurface(auth?.user);
}

export function ManagementSurfaceBoundary({ children }: { children: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  if (auth?.status === 'loading') return null;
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
