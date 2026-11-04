import { withHostFeature } from '@keeco/shared/host/HostFeatureBoundary';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { personalCompanionApi } from './personalCompanionApi';

/** Resolve a server-owned singleton, then enter the ordinary Session page. */
function PersonalCompanionEntry() {
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let active = true;
    setError('');
    void personalCompanionApi
      .ensure()
      .then(({ companion }) => {
        if (active) navigate(`/session/${companion.sessionId}`, { replace: true });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : '暂时无法打开KeeCo，请重试。');
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.tenantId, status, navigate, retry]);
  return (
    <div className="sess-load-state">
      <h1>KeeCo</h1>
      {status === 'unauthenticated' ? (
        <ControlButton className="sess-text-button" onClick={() => requestLogin('manual')}>
          登录
        </ControlButton>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <ControlButton
            className="sess-text-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            重试
          </ControlButton>
        </>
      ) : (
        <p role="status">正在打开…</p>
      )}
      <Link className="sess-text-button" to="/session">
        返回会话
      </Link>
    </div>
  );
}

export default withHostFeature(PersonalCompanionEntry, 'personalCompanion');
