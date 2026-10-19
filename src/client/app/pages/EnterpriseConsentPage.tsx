import { Navigate } from 'react-router-dom';

/** Old bookmarks now lead to connections; resources are granted by enterprise admins. */
export default function EnterpriseConsentPage() {
  return <Navigate to="/profile/connections" replace />;
}
