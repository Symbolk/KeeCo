import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { Button } from '@keeco/components/basic/Controls';
import { apiGet } from '@keeco/shared/api';
import '@keeco/shared/capabilities/capabilities.css';
interface Offer {
  title: string;
  scopeLabel: string;
  canRemember: boolean;
  canAllowTask?: boolean;
  confirmationRequired?: boolean;
  accountAuthorized?: boolean;
  capability: string;
  executorKey: string;
  executorName?: string;
}
export interface PermissionOptions {
  requestKey: string;
  ready: boolean;
  delegationOnly: boolean;
}
export function approvalOptionsKey(runId: string, callId: string, digest: string) {
  return `${runId}:${callId}:${digest}`;
}
export function PersistentPermissionAction({
  runId,
  callId,
  digest,
  busy,
  onAllow,
  onAllowTask,
  onOptions
}: {
  runId: string;
  callId: string;
  digest: string;
  busy: boolean;
  onAllow: (offerDigest: string) => void;
  onAllowTask?: (offerDigest: string) => void;
  onOptions?: (value: PermissionOptions | null) => void;
}) {
  const inRouter = useInRouterContext();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const requestKey = approvalOptionsKey(runId, callId, digest);
  const [result, setResult] = useState<{
    requestKey: string;
    offer: Offer | null;
    offerDigest: string;
    error: boolean;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setResult(undefined);
    onOptions?.(null);
    void apiGet<{ offer: Offer | null; offerDigest: string }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(callId)}/persistent-offer`,
      { signal: controller.signal }
    )
      .then((r) => {
        if (current) {
          setResult({ requestKey, offer: r.offer, offerDigest: r.offerDigest, error: false });
          onOptions?.({
            requestKey,
            ready: true,
            delegationOnly: !!r.offer && !r.offer.accountAuthorized && !r.offer.confirmationRequired
          });
        }
      })
      .catch(() => {
        if (current) {
          setResult({ requestKey, offer: null, offerDigest: '', error: true });
          onOptions?.({ requestKey, ready: false, delegationOnly: false });
        }
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [runId, callId, digest, requestKey, retry, onOptions]);
  if (!result || result.requestKey !== requestKey)
    return <p role="status">{interfaceCopy('正在读取授权选项…')}</p>;
  if (result.error)
    return (
      <div role="alert">
        {interfaceCopy('授权选项暂时无法读取。')}
        <Button type="text" disabled={busy} onClick={() => setRetry((value) => value + 1)}>
          {interfaceCopy('重试')}
        </Button>
      </div>
    );
  const { offer, offerDigest } = result;
  if (!offer || offer.accountAuthorized || (!offer.canRemember && !offer.canAllowTask)) return null;
  const href = `/authorizations?executorKey=${encodeURIComponent(offer.executorKey)}&capability=${encodeURIComponent(offer.capability)}`;
  return (
    <div className="sess-dock-persistent cap-remember">
      <div>
        <strong>
          {interfaceCopy('尚未授权给 {{executor}}', {
            executor: offer.executorName ?? '当前智能体'
          })}{' '}
          · {offer.title}
        </strong>
        <p>{offer.scopeLabel}</p>
      </div>
      <div className="cap-remember-actions">
        {offer.canAllowTask && onAllowTask && (
          <Button
            type="text"
            htmlType="button"
            disabled={busy}
            onClick={() => onAllowTask(offerDigest)}
          >
            {interfaceCopy('本任务允许')}
          </Button>
        )}
        {offer.canRemember && (
          <Button
            type="text"
            htmlType="button"
            disabled={busy}
            onClick={() => onAllow(offerDigest)}
          >
            {interfaceCopy('以后都允许')}
          </Button>
        )}
        {inRouter ? (
          <Link to={href}>{interfaceCopy('管理授权')}</Link>
        ) : (
          <a href={href}>{interfaceCopy('管理授权')}</a>
        )}
      </div>
      <p>
        {interfaceCopy(
          offer.confirmationRequired
            ? '同时批准本次操作；后续操作仍按执行权限确认。'
            : '能力授权不免除后续操作确认。'
        )}
      </p>
      {!offer.canRemember && <p>{interfaceCopy('当前策略不允许保存长期授权。')}</p>}
    </div>
  );
}
