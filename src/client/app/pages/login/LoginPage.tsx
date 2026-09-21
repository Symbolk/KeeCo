import { Navigate } from 'react-router-dom';
import { loginIntentPath } from '@tlaic/shared/auth';

export default function LoginPage() {
  return <Navigate to={loginIntentPath()} replace />;
}
