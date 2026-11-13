import type { ReactNode } from 'react';
import { AuthContext, useAuthSession } from '@keeco/shared/auth/AuthContext';

export function AuthProvider({ children }: { children: ReactNode }) {
  const { value } = useAuthSession();
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
