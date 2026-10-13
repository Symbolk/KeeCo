import { useTranslation } from 'react-i18next';
import { Navigate, Outlet } from 'react-router-dom';
import {
  LOGIN_CONTINUE_PATH,
  consoleAccessFromRoles,
  readLoginContexts,
  useAuth
} from '@keeco/shared/auth';
import { ProductSurfaceNavigation } from '@keeco/components/advanced';
import './ProfileLayout.css';

export default function ProfileLayout() {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  const consoleAccess = consoleAccessFromRoles(user?.roles ?? []);
  const loginContexts = readLoginContexts();

  if (user?.passwordChangeRequired) {
    return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  }

  return (
    <div className="profile-site-shell">
      <header className="profile-site-header">
        <a href="/" className="profile-site-brand" aria-label="返回桌面">
          <img src="/keeco.png" alt="" aria-hidden="true" />
          <span>KeeCo</span>
          <em>个人中心</em>
        </a>
        <ProductSurfaceNavigation
          current="profile"
          locale={i18n.resolvedLanguage || i18n.language}
          showAdmin={
            consoleAccess.admin || loginContexts.some((entry) => entry.surface === 'admin')
          }
          showPlatform={
            consoleAccess.platform || loginContexts.some((entry) => entry.surface === 'platform')
          }
        />
      </header>
      <div className="profile-site-content">
        <Outlet />
      </div>
    </div>
  );
}
