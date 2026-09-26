import { lazy } from 'react';
import { useLocation } from 'react-router-dom';
import { isDesktopHome } from '../../shared/systemAppearance/preferences';
import DesktopHome from './DesktopHome';

const CollaborationAgentPage = lazy(() => import('../pages/CollaborationAgentPage'));

export default function DesktopHomePage() {
  const location = useLocation();
  return isDesktopHome(location) ? <DesktopHome /> : <CollaborationAgentPage />;
}
