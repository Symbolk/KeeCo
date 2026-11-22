import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { ConnectionQRCode } from '@keeco/plugins/connections/client/ConnectionQRCode';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, copyTextToClipboard } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import '@keeco/plugins/connections/client/ConnectionScanDialog.css';

type Issued = {
  authorizationCode: string;
  qrCode?: string;
  invitationId: string;
  expiresAt: string;
  accountId: string;
  displayName: string;
};
export function AccountConnectionCode() {
  const [open, setOpen] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [state, setState] = useState('pending');
  const [statusError, setStatusError] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  useEffect(() => {
    if (!open || !issued || state !== 'pending') return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const result = await apiRequest<{ state: string }>(
          `/api/v1/account/device-access/invitations/${issued.invitationId}`
        );
        if (active) {
          setState(result.state);
          setStatusError(false);
        }
      } catch {
        if (active) setStatusError(true);
      }
      if (active) timer = setTimeout(() => void check(), 3000);
    };
    timer = setTimeout(() => void check(), 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, issued, state]);
  const run = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '连接码未能生成，请重试。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const revoke = async () => {
    if (!issued) return;
    try {
      await apiRequest('/api/v1/connectors/devices/pairing/invitations/revoke', {
        method: 'POST',
        body: { invitationId: issued.invitationId }
      });
    } catch (cause) {
      // A consumed invitation is already unusable; closing must not revoke the new device.
      if (!(cause instanceof ApiError && apiProblemCode(cause) === 'PAIRING_ALREADY_USED'))
        throw cause;
    }
    setIssued(null);
  };
  const generate = () =>
    run(async () => {
      await revoke();
      setIssued(
        await apiRequest<Issued>('/api/v1/account/device-access', { method: 'POST', body: {} })
      );
      setState('pending');
      setStatusError(false);
      setNow(Date.now());
    });
  const expired = issued && (Date.parse(issued.expiresAt) <= now || state === 'expired');
  const retired = state === 'used' || state === 'revoked';
  return (
    <>
      <Button
        type="text"
        onClick={() => {
          setOpen(true);
          void generate();
        }}
      >
        {interfaceCopy('连接手机或电脑')}
      </Button>
      <Modal
        title={interfaceCopy('连接手机或电脑')}
        open={open}
        overlaySize="standard"
        footer={null}
        onCancel={() => {
          if (!busy)
            void run(async () => {
              await revoke();
              setOpen(false);
            });
        }}
      >
        <div className="connection-scan-form">
          {error && <Alert type="error" title={error} />}
          {issued ? (
            <>
              <p>
                {interfaceCopy('账号：')}
                {issued.displayName}
              </p>
              <Disclosure>
                <Disclosure.Summary>{interfaceCopy('账号详情')}</Disclosure.Summary>
                <p>{issued.accountId}</p>
              </Disclosure>
              <p>{interfaceCopy('仅供你自己的设备连接；扫码后可使用该账号已有的企业资源。')}</p>
              {retired ? (
                <StatusNotice as="p" tone={state === 'used' ? 'info' : 'warning'} role="status">
                  {interfaceCopy(
                    state === 'used' ? '连接码已使用，请在设备上查看连接结果。' : '连接码已撤销'
                  )}
                </StatusNotice>
              ) : expired ? (
                <StatusNotice as="p" tone="warning" role="status">
                  {interfaceCopy('连接码已过期')}
                </StatusNotice>
              ) : (
                <ConnectionQRCode value={issued.qrCode ?? issued.authorizationCode} />
              )}
              {statusError && (
                <StatusNotice as="p" tone="warning" role="status">
                  {interfaceCopy('暂时无法核验连接码状态，正在重试。')}
                </StatusNotice>
              )}
              <p>
                {interfaceCopy('有效至')} {new Date(issued.expiresAt).toLocaleTimeString()}
              </p>
              <Button
                type="text"
                disabled={!!expired || retired || busy}
                onClick={() =>
                  void run(async () => {
                    if (!(await copyTextToClipboard(issued.qrCode ?? issued.authorizationCode)))
                      throw new Error('复制失败，请重试。');
                  })
                }
              >
                {interfaceCopy('复制连接码')}
              </Button>
              <Button type="text" loading={busy} onClick={() => void run(revoke)}>
                {interfaceCopy('撤销连接码')}
              </Button>
            </>
          ) : busy ? (
            <StatusNotice as="p" tone="loading" role="status">
              {interfaceCopy('正在生成二维码…')}
            </StatusNotice>
          ) : null}
          {(!issued || expired || retired) && !busy && (
            <Button type="primary" loading={busy} onClick={() => void generate()}>
              {interfaceCopy('生成连接二维码')}
            </Button>
          )}
        </div>
      </Modal>
    </>
  );
}
