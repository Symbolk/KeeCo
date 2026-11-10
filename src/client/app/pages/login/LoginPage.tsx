import { Navigate } from 'react-router-dom';
import { loginIntentPath } from '@keeco/shared/auth';

export default function LoginPage() {
  return <Navigate to={loginIntentPath()} replace />;
}
