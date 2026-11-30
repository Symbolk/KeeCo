import { ContentState } from '@keeco/components/basic/ContentState';
import { approvalOptionsKey } from '@keeco/shared/pluginUI/permissionControl';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { apiGet } from '@keeco/shared/api';
interface Offer {
  title: string;
  taskScope?: { expiresAt: string };
  scopeLabel: string;
  executorName?: string;
}
export function TaskPermissionAction({
  runId,
  callId,
  digest,
  busy,
  onAllowTask,
  onOffer,
  children
}: {
  runId: string;
  callId: string;
  digest: string;
  busy: boolean;
  onAllowTask: (offerDigest: string) => void;
  onOffer?: (requestKey: string | null) => void;
  children?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const requestKey = approvalOptionsKey(runId, callId, digest);
  const [result, setResult] = useState<{
    requestKey: string;
    offer: Offer | null;
    offerDigest: string | null;
    error: boolean;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setResult(undefined);
    onOffer?.(null);
    void apiGet<{ offer: Offer | null; offerDigest: string | null }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(callId)}/task-authorization`,
      { signal: controller.signal }
    )
      .then((r) => {
        if (current) {
          setResult({
            requestKey,
            offer: r.offer,
            offerDigest: r.offerDigest,
            error: false
          });
          onOffer?.(r.offer?.taskScope && r.offerDigest ? requestKey : null);
        }
      })
      .catch(() => {
        if (current) {
          setResult({ requestKey, offer: null, offerDigest: null, error: true });
        }
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [runId, callId, requestKey, retry, onOffer]);
  const current = result?.requestKey === requestKey ? result : undefined;
  const offer = current?.offer;
  const offerDigest = current?.offerDigest;
  const task =
    offer?.taskScope && offerDigest ? { offer, offerDigest, scope: offer.taskScope } : null;
  return (
    <>
      {!current && (
        <ContentState busy title={interfaceCopy('正在读取授权选项…')} className="sess-dock-scope" />
      )}
      {current?.error && (
        <StatusNotice as="p" tone="warning" className="sess-dock-scope" role="alert">
          {interfaceCopy('授权选项暂时无法读取。')}
          <Button type="text" disabled={busy} onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        </StatusNotice>
      )}
      {task && <p className="sess-dock-scope">{task.offer.scopeLabel}</p>}
      <footer className="sess-dock-actions">
        {task && (
          <Disclosure className="sess-dock-permission-detail">
            <Disclosure.Summary>{interfaceCopy('授权范围')}</Disclosure.Summary>
            <div className="sess-dock-permission-body">
              <strong>{task.offer.title}</strong>
              <p>
                {interfaceCopy('执行者：{{executor}}', {
                  executor: task.offer.executorName ?? interfaceCopy('当前智能体')
                })}
              </p>
              <p>
                {interfaceCopy('任务结束时失效，最晚 {{time}}。', {
                  time: new Date(task.scope.expiresAt).toLocaleString()
                })}
              </p>
            </div>
          </Disclosure>
        )}
        {children}
        {task && (
          <Button
            type="primary"
            htmlType="button"
            disabled={busy}
            onClick={() => onAllowTask(task.offerDigest)}
          >
            {interfaceCopy('允许本任务')}
          </Button>
        )}
      </footer>
    </>
  );
}
