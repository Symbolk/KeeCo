import type { ReactNode } from 'react';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { LoadFailure } from '@keeco/components/basic/LoadFailure';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { AuthContext, useAuthSession } from '@keeco/shared/auth/AuthContext';

export function AuthProvider({ children }: { children: ReactNode }) {
  const { value, retryStartup, startingNativeHost } = useAuthSession();
  if (retryStartup) {
    return <LoadFailure title={interfaceCopy('本机服务启动失败。')} onRetry={retryStartup} />;
  }
  if (startingNativeHost) return <BrandLoading />;
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
