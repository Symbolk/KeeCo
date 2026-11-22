import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { sessionLaunchContext } from './sessionLaunchContext';
/** Read-only translation of old URLs. Opening a link never submits a message. */
import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { apiGet } from '@keeco/shared/api';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';

export default function LegacySessionRedirect() {
  const location = useLocation();
  const signedIn = useSignedIn();
  const query = new URLSearchParams(location.search);
  const sourceId = query.get('cid')?.trim();
  const [resolved, setResolved] = useState<{
    sourceId: string;
    sessionId?: string;
    error?: string;
  }>();
  useEffect(() => {
    if (!sourceId || !signedIn) return;
    let active = true;
    void apiGet<{ sessionId: string }>(
      `/api/v1/session-aliases/collaboration/${encodeURIComponent(sourceId)}`
    )
      .then((result) => {
        if (active) setResolved({ sourceId, sessionId: result.sessionId });
      })
      .catch(() => {
        if (active) setResolved({ sourceId, error: '此历史会话尚未迁移或当前无权访问。' });
      });
    return () => {
      active = false;
    };
  }, [sourceId, signedIn]);
  if (sourceId) {
    if (!signedIn) return <Navigate to="/session" replace />;
    if (resolved?.sourceId !== sourceId)
      return (
        <StatusNotice as="p" tone="loading" role="status">
          正在打开会话…
        </StatusNotice>
      );
    if (resolved.sessionId)
      return <Navigate to={`/session/${encodeURIComponent(resolved.sessionId)}`} replace />;
    return (
      <StatusNotice as="p" tone="error" role="alert">
        {resolved.error}
      </StatusNotice>
    );
  }
  return (
    <Navigate to="/session" replace state={sessionLaunchContext(location.search, location.state)} />
  );
}
