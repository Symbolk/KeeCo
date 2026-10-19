import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { apiCommand } from '@keeco/shared/api';

/** Installed applications enter the ordinary Session page, including its
 * approvals, questions, history, tools, cancellation and recovery. */
export function AgentSessionEntry({
  runtimeSessionId,
  title
}: {
  runtimeSessionId: string;
  title: string;
}) {
  const [result, setResult] = useState<{ key: string; sessionId: string; agentId: string }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    setError(undefined);
    void apiCommand<{ sessionId: string; agentId: string }>(
      '/api/v1/agent-executions/conversation',
      { runtimeSessionId }
    )
      .then((value) => {
        if (active) setResult({ ...value, key: runtimeSessionId });
      })
      .catch(() => {
        if (active) setError('无法打开智能体会话，请重新打开应用。');
      });
    return () => {
      active = false;
    };
  }, [runtimeSessionId]);
  if (error) return <p role="alert">{error}</p>;
  if (result?.key !== runtimeSessionId) return <p role="status">正在打开会话…</p>;
  return (
    <Navigate
      to={`/session/${encodeURIComponent(result.sessionId)}`}
      replace
      state={{ mentionAgent: { id: result.agentId, name: title } }}
    />
  );
}
