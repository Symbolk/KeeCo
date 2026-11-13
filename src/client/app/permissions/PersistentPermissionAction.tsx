import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { apiGet } from '@keeco/shared/api';
interface Offer {
  title: string;
  taskScope?: { title: string; expiresAt: string };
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
  /** The task-scoped grant is offered and becomes the primary action. */
  taskPrimary: boolean;
}
export function approvalOptionsKey(runId: string, callId: string, digest: string) {
  return `${runId}:${callId}:${digest}`;
}
/**
 * Renders the approval footer: the per-call decisions passed as `children`
 * share one action row with the task / remembered permission offered by the
 * server, so a request has a single set of choices and one primary action.
 */
export function PersistentPermissionAction({
  compact = false,
  runId,
  callId,
  digest,
  busy,
  onAllow,
  onAllowTask,
  onOptions,
  children
}: {
  compact?: boolean;
  runId: string;
  callId: string;
  digest: string;
  busy: boolean;
  onAllow: (offerDigest: string) => void;
  onAllowTask?: (offerDigest: string) => void;
  onOptions?: (value: PermissionOptions | null) => void;
  children?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const requestKey = approvalOptionsKey(runId, callId, digest);
  const canAllowTask = !!onAllowTask;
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
            delegationOnly:
              !!r.offer && !r.offer.accountAuthorized && !r.offer.confirmationRequired,
            taskPrimary: !!r.offer?.canAllowTask && canAllowTask
          });
        }
      })
      .catch(() => {
        if (current) {
          setResult({ requestKey, offer: null, offerDigest: '', error: true });
          onOptions?.({ requestKey, ready: false, delegationOnly: false, taskPrimary: false });
        }
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [runId, callId, digest, requestKey, retry, onOptions, canAllowTask]);
  const footer = (extra?: ReactNode) => (
    <footer className="sess-dock-actions">
      {children}
      {extra}
    </footer>
  );
  if (!result || result.requestKey !== requestKey)
    return (
      <>
        <p className="sess-dock-scope" role="status">
          {interfaceCopy('正在读取授权选项…')}
        </p>
        {footer()}
      </>
    );
  if (result.error)
    return (
      <>
        <p className="sess-dock-scope" role="alert">
          {interfaceCopy('授权选项暂时无法读取。')}
          <Button type="text" disabled={busy} onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        </p>
        {footer()}
      </>
    );
  const { offer, offerDigest } = result;
  if (
    !offer ||
    (offer.accountAuthorized && !offer.taskScope) ||
    (!offer.canRemember && !offer.canAllowTask)
  )
    return footer();
  const executor = offer.executorName ?? interfaceCopy('当前智能体');
  return (
    <>
      {compact ? (
        <Disclosure className="sess-dock-permission-detail">
          <Disclosure.Summary>
            {interfaceCopy('授权范围')} · {offer.title}
          </Disclosure.Summary>
          <p>{offer.scopeLabel}</p>
          <p>{interfaceCopy('执行者：{{executor}}', { executor })}</p>
          {offer.taskScope ? (
            <p>
              {interfaceCopy('任务结束时失效，最晚 {{time}}。', {
                time: new Date(offer.taskScope.expiresAt).toLocaleString()
              })}
            </p>
          ) : null}
          {offer.confirmationRequired ? <p>{interfaceCopy('后续操作仍按执行权限确认。')}</p> : null}
        </Disclosure>
      ) : offer.taskScope ? (
        <p className="sess-dock-scope">
          {interfaceCopy('允许本任务后，{{executor}}可处理{{scope}}', {
            executor,
            scope: offer.scopeLabel
          })}
          {interfaceCopy('任务结束时失效，最晚 {{time}}。', {
            time: new Date(offer.taskScope.expiresAt).toLocaleString(undefined, {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            })
          })}
        </p>
      ) : (
        <p className="sess-dock-scope">
          {interfaceCopy('尚未授权给 {{executor}}', { executor })} · {offer.title}：
          {offer.scopeLabel}
          {interfaceCopy(
            offer.confirmationRequired
              ? '同时批准本次操作；后续操作仍按执行权限确认。'
              : '能力授权不免除后续操作确认。'
          )}
          {!offer.canRemember && interfaceCopy('当前策略不允许保存长期授权。')}
        </p>
      )}
      {footer(
        <>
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
          {offer.canAllowTask && onAllowTask && (
            <Button
              type={compact || offer.taskScope ? 'primary' : 'text'}
              htmlType="button"
              disabled={busy}
              onClick={() => onAllowTask(offerDigest)}
            >
              {interfaceCopy(offer.taskScope ? '允许本任务' : '本任务允许')}
            </Button>
          )}
        </>
      )}
    </>
  );
}
