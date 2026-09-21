import { Navigate, useLocation } from 'react-router-dom';
import { CollaborationDefaultsSettingsPage } from '../shells/CollaborationDefaultsSettings';

export default function SettingsPage() {
  const location = useLocation();
  const migratedHref = migratedSettingsHref(location.search);
  if (migratedHref) return <Navigate to={migratedHref} replace />;
  return <CollaborationDefaultsSettingsPage />;
}

export function migratedSettingsHref(search: string): string | undefined {
  switch (new URLSearchParams(search).get('section')) {
    case 'models':
      return '/profile';
    case 'model-access':
      return '/profile/model-access';
    case 'api-keys':
      return '/profile/api-keys';
    case 'notifications':
      return '/notifications';
    case 'memory':
      return '/memory';
    default:
      return undefined;
  }
}
