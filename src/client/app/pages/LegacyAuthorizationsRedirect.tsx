import { Navigate, useLocation } from 'react-router-dom';

/** Retired overview links lead to application settings; decisions stay in their sessions. */
export function LegacyAuthorizationsRedirect() {
  const location = useLocation();
  const waiting = new URLSearchParams(location.search).get('view') === 'waiting';
  return (
    <Navigate
      to={waiting ? '/' : '/settings/capabilities/applications'}
      state={location.state}
      replace
    />
  );
}
