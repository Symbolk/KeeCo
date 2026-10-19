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
  const auth = useContext(AuthContext);
  return hasManagementSurface(auth?.user);
}

export function ManagementSurfaceBoundary({ children }: { children: ReactNode }) {
  const auth = useContext(AuthContext);
  if (auth?.status === 'loading') return null;
  if (!hasManagementSurface(auth?.user)) return <p role="status">当前入口不可用。</p>;
  return children;
}
