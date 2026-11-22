import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiCommand } from '@keeco/shared/api';
import { Button } from '@keeco/components/basic/Controls';

type Approval = {
  runId: string;
  callId: string;
  capability: string;
  arguments: Record<string, unknown>;
  requestDigest: string;
};
/** Authoring shares the existing run approval endpoint and exact request digest. */
export function AuthoringToolApprovals({
  sessionId,
  enabled
}: {
  sessionId: string;
  enabled: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const query = useQuery({
    queryKey: ['authoring-tool-approvals', sessionId],
    queryFn: () =>
      apiGet<{ approvals: Approval[] }>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/authoring-tool-approvals`
      ),
    enabled,
    refetchInterval: enabled ? 1000 : false
  });
  const decide = async (approval: Approval, decision: 'approved' | 'rejected') => {
    setBusy(approval.callId);
    setError(undefined);
    try {
      await apiCommand(
        `/api/v1/runs/${encodeURIComponent(approval.runId)}/approvals/${encodeURIComponent(approval.callId)}`,
        { requestDigest: approval.requestDigest, decision }
      );
      await query.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '授权操作未完成');
    } finally {
      setBusy(undefined);
    }
  };
  if (!enabled) return null;
  if (query.error)
    return (
      <StatusNotice as="p" tone="error" role="alert">
        {interfaceCopy('工具授权读取失败，请刷新后重试。')}
      </StatusNotice>
    );
  if (!query.data?.approvals.length) return null;
  return (
    <section aria-label={interfaceCopy('创建与优化的工具授权')}>
      {query.data.approvals.map((approval) => (
        <div key={approval.callId}>
          <strong>{approval.capability}</strong>
          <pre>{JSON.stringify(approval.arguments, null, 2)}</pre>
          <Button disabled={Boolean(busy)} onClick={() => void decide(approval, 'approved')}>
            {interfaceCopy('允许本次操作')}
          </Button>
          <Button disabled={Boolean(busy)} onClick={() => void decide(approval, 'rejected')}>
            {interfaceCopy('拒绝')}
          </Button>
        </div>
      ))}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
    </section>
  );
}
