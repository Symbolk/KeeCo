import { Navigate, useLocation } from 'react-router-dom';

/** Retired overview links lead to plugin settings; decisions stay in their sessions. */
export function LegacyAuthorizationsRedirect() {
  const location = useLocation();
  const waiting = new URLSearchParams(location.search).get('view') === 'waiting';
  return (
    <Navigate
      to={waiting ? '/' : '/market/plugins?view=installed'}
      state={location.state}
      replace
    />
  );
}
