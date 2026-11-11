import type { ReactNode } from 'react';
import { AuthContext, useAuthSession } from '@keeco/shared/auth/AuthContext';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ContentState } from '../../basic/ContentState';

export function AuthProvider({ children }: { children: ReactNode }) {
  const { value, localAccessRequired } = useAuthSession();
  if (localAccessRequired)
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('浏览器尚未获得本机访问权限')}
        description={interfaceCopy('在 KeeCo 桌面应用的 KeeCo 菜单中选择“授权并在浏览器打开”。')}
      />
    );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
