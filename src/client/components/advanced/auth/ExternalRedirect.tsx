import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { unauthenticatedLoginRedirect } from '@keeco/shared/auth/loginFlow';

/** Leave the current SPA basename while keeping redirects out of render side effects. */
export function ExternalRedirect({ to }: { to: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useEffect(() => {
    window.location.replace(to);
  }, [to]);

  return <BrandLoading label={interfaceCopy('正在跳转')} />;
}

/** Send an unauthenticated visitor to the unified /login entry. */
export function UnauthenticatedRedirect({
  loginPath,
  externalLoginPath
}: {
  loginPath?: string;
  externalLoginPath?: string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (externalLoginPath) return <ExternalRedirect to={externalLoginPath} />;
  if (loginPath) return <Navigate to={loginPath} replace />;
  const target = unauthenticatedLoginRedirect();
  if (target.external) return <ExternalRedirect to={target.to} />;
  return <Navigate to={target.to} replace />;
}
