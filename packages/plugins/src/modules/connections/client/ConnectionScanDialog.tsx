import { ContentState } from '@keeco/components/basic/ContentState';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScanLine } from 'lucide-react';
import { Alert, Button, Input, Modal } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { nativeCodeScanner, scannerError } from '@keeco/shared/scan/codeScanner';
import { resolveScanContent, type ScanAction } from '@keeco/shared/scan/scanContent';
import { ConnectionConfirmation } from './ConnectionConfirmation';
import './ConnectionScanDialog.css';
import { ConnectionBrowserButton } from './ConnectionBrowserButton';

const invalidAccountInput = '请使用 KeeCo 网页发出的连接码或企业邀请。';

export type ScanDialogProps = {
  open: boolean;
  onClose(): void;
  startCamera?: boolean;
  title?: string;
};

export function ConnectionScanDialog({
  open,
  onClose,
  startCamera = true,
  title,
  accountOnly = false,
  onAccountConnected,
  renderRemoteDevice
}: ScanDialogProps & {
  accountOnly?: boolean;
  onAccountConnected?(): void;
  renderRemoteDevice?(code: string): ReactNode;
}) {
  const [action, setAction] = useState<ScanAction | null>(null);
  const [value, setValue] = useState('');
  const showInputInitially = !accountOnly && (!startCamera || !nativeCodeScanner());
  const [manual, setManual] = useState(showInputInitially);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const request = useRef(0);
  const scanningRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const accept = (text: string) => {
    setError('');
    try {
      const next = resolveScanContent(text);
      if (accountOnly && (next.kind !== 'connection' || next.connection.kind === 'device'))
        throw new Error(invalidAccountInput);
      setAction(next);
    } catch (cause) {
      setError(accountOnly ? invalidAccountInput : (cause as Error).message);
    }
  };
  const scan = async () => {
    const scanner = nativeCodeScanner();
    if (!scanner || scanningRef.current) return;
    const current = ++request.current;
    scanningRef.current = true;
    setScanning(true);
    setError('');
    try {
      const result = await scanner.scan();
      if (current !== request.current) return;
      if (result.status === 'cancelled') closeRef.current();
      else accept(result.value);
    } catch (cause) {
      if (current === request.current) setError(scannerError(cause));
    } finally {
      if (current === request.current) {
        scanningRef.current = false;
        setScanning(false);
      }
    }
  };
  useEffect(() => {
    if (!open) return;
    setAction(null);
    setValue('');
    setError('');
    setManual(showInputInitially);
    if (startCamera) void scan();
    return () => {
      request.current += 1;
      scanningRef.current = false;
      nativeCodeScanner()?.cancel();
    };
    // A system scan owns one native request until closed or dispatched.
  }, [open]);
  if (action?.kind === 'agent-card')
    return (
      <Modal
        open={open}
        title={interfaceCopy('KeeCo 智能体名片')}
        onCancel={onClose}
        footer={null}
        overlaySize="compact"
      >
        <p>{action.origin}</p>
        <p>{interfaceCopy('将在这个站点查看名片。不会连接设备，也不会共享当前账号。')}</p>
        <ConnectionBrowserButton url={`${action.origin}/agent-cards/${action.agentId}`}>
          {interfaceCopy('查看名片')}
        </ConnectionBrowserButton>
      </Modal>
    );
  if (
    action?.kind === 'connection' &&
    action.connection.kind === 'device' &&
    action.connection.remote
  )
    return renderRemoteDevice?.(action.connection.code);
  if (action?.kind === 'connection')
    return (
      <ConnectionConfirmation
        open={open}
        connection={action.connection}
        onClose={onClose}
        {...(onAccountConnected ? { onAccountConnected } : {})}
        onRescan={() => {
          setAction(null);
          if (startCamera && nativeCodeScanner()) void scan();
        }}
      />
    );
  return (
    <Modal
      open={open}
      title={title ?? interfaceCopy(accountOnly ? '连接 KeeCo 账号' : '扫一扫')}
      overlaySize="standard"
      footer={null}
      onCancel={onClose}
    >
      <div className="connection-scan-form">
        {error && <Alert type="error" title={interfaceCopy(error)} />}
        {accountOnly && !scanning && !manual && (
          <ul className="connection-scan-notes">
            <li>
              {interfaceCopy(
                nativeCodeScanner()
                  ? '在 KeeCo 网页选择「扫码连接其他设备」。'
                  : '在 KeeCo 网页选择「连接本机桌面应用」，或使用已有邀请。'
              )}
            </li>
          </ul>
        )}
        {scanning ? (
          <ContentState busy title={interfaceCopy('正在打开相机…')} />
        ) : (
          <>
            {nativeCodeScanner() && (
              <Button variant="outlined" icon={<ScanLine size={20} />} onClick={() => void scan()}>
                {interfaceCopy('扫一扫')}
              </Button>
            )}
            {manual ? (
              <form
                className="connection-scan-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  accept(value);
                }}
              >
                <Input.TextArea
                  aria-label={interfaceCopy(accountOnly ? '连接码或企业邀请' : '二维码内容')}
                  placeholder={interfaceCopy(
                    accountOnly ? '粘贴连接码或企业邀请链接' : '粘贴二维码内容或邀请链接'
                  )}
                  value={value}
                  rows={3}
                  maxLength={16000}
                  onChange={(event) => setValue(event.target.value)}
                />
                <Button type="primary" htmlType="submit" disabled={!value.trim()}>
                  {interfaceCopy('继续')}
                </Button>
              </form>
            ) : (
              <Button variant="outlined" onClick={() => setManual(true)}>
                {interfaceCopy(accountOnly ? '使用已有邀请' : '粘贴内容')}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function AccountConnectionDialog(
  props: Omit<ScanDialogProps, 'startCamera'> & { onAccountConnected(): void }
) {
  return <ConnectionScanDialog {...props} accountOnly />;
}
