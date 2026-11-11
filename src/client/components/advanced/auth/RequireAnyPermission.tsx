import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { hasPermission } from '@keeco/shared/auth/rbac';
import { useAuth } from '@keeco/shared/auth/useCurrentUser';
import { LOGIN_CONTINUE_PATH } from '@keeco/shared/auth/loginFlow';
import type { Permission } from '@keeco/shared/auth/rbac';
import { UnauthenticatedRedirect } from '@keeco/components/advanced/auth/ExternalRedirect';

/**
 * Auth boundary that admits the user if they hold ANY of the given
 * permissions. Used for shell routes served to several center roles
 * (e.g. /center admits both tenant.manage operators and platform.audit.view
 * auditors; individual pages apply their own stricter RequirePermission).
 */
export function RequireAnyPermission({
  perms,
  loginPath,
  externalLoginPath,
  children
}: {
  perms: Permission[];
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
  if (!perms.some((p) => hasPermission(user.roles, p))) {
    return <Navigate to="/forbidden" replace />;
  }
  return <>{children}</>;
}
