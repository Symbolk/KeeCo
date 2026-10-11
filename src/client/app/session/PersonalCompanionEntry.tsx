import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { PersonalSpaceEntry } from '../../shared/auth/PersonalSpaceEntry';
import { ApiError } from '@tlaic/shared/api';
import { personalCompanionApi } from './personalCompanionApi';

/** Resolve a server-owned singleton, then enter the ordinary Session page. */
export default function PersonalCompanionEntry() {
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [needsPersonal, setNeedsPersonal] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let active = true;
    setError('');
    setNeedsPersonal(false);
    void personalCompanionApi
      .ensure()
      .then(({ companion }) => {
        if (active) navigate(`/session/${companion.sessionId}`, { replace: true });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : '暂时无法打开交心，请重试。');
        setNeedsPersonal(cause instanceof ApiError && cause.status === 403);
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.tenantId, status, navigate, retry]);
  return (
    <div className="sess-load-state">
      <h1>交心</h1>
      {status === 'unauthenticated' ? (
        <button className="sess-text-button" onClick={() => requestLogin('manual')}>
          登录
        </button>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          {needsPersonal ? (
            <PersonalSpaceEntry label="进入个人空间" />
          ) : (
            <button className="sess-text-button" onClick={() => setRetry((value) => value + 1)}>
              重试
            </button>
          )}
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
