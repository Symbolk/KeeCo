import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { PeerConnectionView } from '@keeco/contracts';
import { Button, Checkbox, ProductStatus } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ConnectionVerification } from './ConnectionVerification';
import { useState } from 'react';

export function PeerConnectionStatus({
  pair
}: {
  pair: Pick<PeerConnectionView, 'state' | 'revocationPending' | 'acknowledged' | 'direction'>;
}) {
  const value = pair.revocationPending
    ? 'revoking'
    : pair.state === 'pending' || (pair.state === 'paired' && !pair.acknowledged)
      ? 'confirmation'
      : pair.state === 'expired'
        ? 'request_expired'
        : pair.state;
  const detail =
    value === 'confirmation'
      ? interfaceCopy(
          pair.direction === 'incoming' && pair.state === 'pending'
            ? '请核对两台设备上的数字'
            : '等待另一台设备确认'
        )
      : value === 'revoking'
        ? interfaceCopy('本机访问已撤销，对方尚未确认收到')
        : undefined;
  return <ProductStatus domain="device" value={value} description={detail} />;
}

/** Pairing is not a resource grant or proof that a device is currently reachable. */
export function PeerPairingStatus({
  pair,
  busy,
  clientOnly,
  ownerSessionAccessAvailable,
  onDecide
}: {
  pair: PeerConnectionView;
  busy: boolean;
  clientOnly?: boolean | undefined;
  ownerSessionAccessAvailable?: boolean | undefined;
  onDecide(approve: boolean, useOwnerSessions?: true): void;
}) {
  const [useOwnerSessions, setUseOwnerSessions] = useState(false);
  const complete = pair.state === 'paired' && pair.acknowledged;
  return (
    <div className="local-peer-verification">
      <strong>{pair.label}</strong>
      <StatusNotice
        as="p"
        tone={
          complete
            ? 'info'
            : pair.state === 'paired'
              ? 'loading'
              : pair.state === 'pending'
                ? 'info'
                : pair.state === 'rejected'
                  ? 'info'
                  : 'warning'
        }
        role="status"
      >
        {interfaceCopy(
          complete
            ? '配对完成'
            : pair.state === 'paired'
              ? '等待另一台设备确认完成…'
              : pair.state === 'pending'
                ? pair.direction === 'incoming'
                  ? '请核对两台设备上的数字'
                  : '请在另一台设备上核对并允许连接'
                : pair.state === 'rejected'
                  ? pair.direction === 'incoming'
                    ? '已拒绝连接'
                    : '对方已拒绝连接'
                  : pair.state === 'expired'
                    ? '连接请求已过期'
                    : '连接已撤销'
        )}
      </StatusNotice>
      {pair.state === 'pending' && (
        <>
          <ConnectionVerification code={pair.verificationCode} />
          {pair.direction === 'incoming' && (
            <>
              <p>{interfaceCopy('数字一致且认识此设备时再确认。')}</p>
              {ownerSessionAccessAvailable && (
                <Checkbox
                  checked={useOwnerSessions}
                  disabled={busy}
                  onChange={(event) => setUseOwnerSessions(event.target.checked)}
                >
                  {interfaceCopy('这是我的设备，可用我的账号访问会话')}
                </Checkbox>
              )}
              <div className="local-peer-actions">
                <Button
                  type="primary"
                  loading={busy}
                  disabled={!pair.verificationCode}
                  onClick={() => onDecide(true, useOwnerSessions ? true : undefined)}
                >
                  {interfaceCopy('一致，允许连接')}
                </Button>
                <Button variant="outlined" disabled={busy} onClick={() => onDecide(false)}>
                  {interfaceCopy('拒绝')}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {complete && !clientOnly && (
        <StatusNotice
          as="p"
          tone={
            pair.useOwnerSessions ||
            pair.grants.some((grant) => !grant.revoked && Date.parse(grant.expiresAt) > Date.now())
              ? 'warning'
              : 'neutral'
          }
        >
          {interfaceCopy(
            pair.useOwnerSessions
              ? '此设备可用你的账号访问会话。'
              : pair.grants.some(
                    (grant) => !grant.revoked && Date.parse(grant.expiresAt) > Date.now()
                  )
                ? '已保留现有访问权限。'
                : '尚未允许访问本机内容。'
          )}
        </StatusNotice>
      )}
    </div>
  );
}
