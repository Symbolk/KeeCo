import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { useCan } from '@keeco/shared/auth/useCan';
import { useAuth } from '@keeco/shared/auth/useCurrentUser';
import { LOGIN_CONTINUE_PATH } from '@keeco/shared/auth/loginFlow';
import type { Permission } from '@keeco/shared/auth/rbac';
import { UnauthenticatedRedirect } from '@keeco/components/advanced/auth/ExternalRedirect';

interface RequirePermissionProps {
  perm: Permission;
  fallback?: ReactNode;
  /** 未登录时跳到哪里；缺省回到统一 /login。 */
  loginPath?: string;
  /** Canonical route outside the current SPA basename. */
  externalLoginPath?: string;
  children: ReactNode;
}

/**
 * 路由级权限守护：
 * - loading（/me 预取中）→ 显示 spinner，不跳转，避免引导期闪烁到 /login
 * - 未登录 → 跳 /login
 * - 已登录但无权限 → 渲染 fallback；fallback 缺省时跳 /forbidden
 */
export function RequirePermission({
  perm,
  fallback,
  loginPath,
  externalLoginPath,
  children
}: RequirePermissionProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user, status } = useAuth();
  const allowed = useCan(perm);

  if (status === 'loading') {
    return <BrandLoading label={interfaceCopy('正在验证登录状态')} />;
  }

  if (!user) {
    return <UnauthenticatedRedirect loginPath={loginPath} externalLoginPath={externalLoginPath} />;
  }

  if (user.passwordChangeRequired) {
    return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  }

  if (!allowed) {
    if (fallback !== undefined) {
      return <>{fallback}</>;
    }
    return <Navigate to="/forbidden" replace />;
  }

  return <>{children}</>;
}
