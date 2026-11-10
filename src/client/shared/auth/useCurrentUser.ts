import { useContext } from 'react';
import { AuthContext, type AuthUser } from './AuthContext';

export function useCurrentUser(): AuthUser | null {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useCurrentUser must be used inside <AuthProvider>');
  }
  return ctx.user;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
