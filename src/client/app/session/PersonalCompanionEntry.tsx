import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { withHostFeature } from '@keeco/components/advanced/HostFeatureBoundary';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { readPersonalCompanionRoute } from './personalCompanionApi';

/** Resolve an old bookmark without creating a resident session. */
function PersonalCompanionEntry() {
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const navigate = useNavigate();
  const { search, hash } = useLocation();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let active = true;
    setError('');
    void readPersonalCompanionRoute(search + hash)
      .then((route) => {
        if (active) navigate(route, { replace: true });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : '暂时无法打开KeeCo，请重试。');
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.tenantId, status, navigate, retry, search, hash]);
  return (
    <div className="sess-load-state">
      <h1>KeeCo</h1>
      {status === 'unauthenticated' ? (
        <ControlButton className="sess-text-button" onClick={() => requestLogin('manual')}>
          登录
        </ControlButton>
      ) : error ? (
        <>
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
          <ControlButton
            className="sess-text-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            重试
          </ControlButton>
        </>
      ) : (
        <ContentState busy title={'正在打开…'} />
      )}
      <Link className="sess-text-button" to="/session">
        返回会话
      </Link>
    </div>
  );
}

export default withHostFeature(PersonalCompanionEntry, 'personalCompanion');
