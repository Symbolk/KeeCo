import { lazy } from 'react';
import { useLocation } from 'react-router-dom';
import { isDesktopHome } from './isDesktopHome';
import DesktopHome from './DesktopHome';

const LegacySessionRedirect = lazy(() => import('../session/LegacySessionRedirect'));

export default function DesktopHomePage() {
  const location = useLocation();
  return isDesktopHome(location) ? <DesktopHome /> : <LegacySessionRedirect />;
}
