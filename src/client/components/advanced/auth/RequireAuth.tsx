import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { useAuth } from '@keeco/shared/auth/useCurrentUser';
import { LOGIN_CONTINUE_PATH } from '@keeco/shared/auth/loginFlow';
import { UnauthenticatedRedirect } from '@keeco/components/advanced/auth/ExternalRedirect';

/**
 * Auth boundary: render children only when authenticated.
 * - loading (/me 预取中) → spinner，不跳转
 * - 未登录 → 统一回到 /login
 * Used by apps whose root route must be authenticated (e.g. employee self-service).
 */
export function RequireAuth({
  loginPath,
  externalLoginPath,
  children
}: {
  loginPath?: string;
  externalLoginPath?: string;
  children: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user, status } = useAuth();

  if (status === 'loading') {
    return <BrandLoading label={interfaceCopy('正在验证登录状态')} />;
  }
  if (!user) {
    return <UnauthenticatedRedirect loginPath={loginPath} externalLoginPath={externalLoginPath} />;
  }
  if (user.passwordChangeRequired) {
    return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  }
  return <>{children}</>;
}
