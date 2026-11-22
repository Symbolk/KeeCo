import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Alert, Button, Input, Modal } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { nativeCodeScanner, scannerError } from '@keeco/shared/scan/codeScanner';
import { resolveScanContent, type ScanAction } from '@keeco/shared/scan/scanContent';
import { ConnectionConfirmation } from './ConnectionConfirmation';
import './ConnectionScanDialog.css';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PeerConnectionsStatus } from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import { PeerConnectDialog } from './PeerConnectDialog';
import { ConnectionBrowserButton } from './ConnectionBrowserButton';

export function SystemScanDialog({
  open,
  onClose,
  startCamera = true,
  title
}: {
  open: boolean;
  onClose(): void;
  startCamera?: boolean;
  title?: string;
}) {
  const [action, setAction] = useState<ScanAction | null>(null);
  const client = useQueryClient();
  const remoteCode =
    action?.kind === 'connection' && action.connection.kind === 'device' && action.connection.remote
      ? action.connection.code
      : undefined;
  const host = useQuery({
    queryKey: ['local-peer-connections'],
    enabled: Boolean(remoteCode),
    retry: false,
    queryFn: () =>
      apiRequest<PeerConnectionsStatus>('/api/v1/connectors/devices/lan/status', {
        method: 'POST',
        body: {}
      })
  });
  const [value, setValue] = useState('');
  const [manual, setManual] = useState(!startCamera || !nativeCodeScanner());
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const request = useRef(0);
  const scanningRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const accept = (text: string) => {
    setError('');
    try {
      setAction(resolveScanContent(text));
    } catch (cause) {
      setError((cause as Error).message);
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
    setManual(!startCamera || !nativeCodeScanner());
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
  if (remoteCode)
    return (
      <PeerConnectDialog
        initialCode={remoteCode}
        remoteAvailable={Boolean(host.data?.remoteAvailable)}
        name={
          host.data?.device?.label ?? host.data?.defaultDeviceLabel ?? interfaceCopy('本机设备')
        }
        onClose={onClose}
        onChanged={() => {
          void client.invalidateQueries({ queryKey: ['local-peer-connections'] });
        }}
      />
    );
  if (action?.kind === 'connection')
    return (
      <ConnectionConfirmation
        open={open}
        connection={action.connection}
        onClose={onClose}
        onRescan={() => {
          setAction(null);
          if (startCamera && nativeCodeScanner()) void scan();
        }}
      />
    );
  return (
    <Modal
      open={open}
      title={title ?? interfaceCopy('扫一扫')}
      overlaySize="standard"
      footer={null}
      onCancel={onClose}
    >
      <div className="connection-scan-form">
        {error && <Alert type="error" title={interfaceCopy(error)} />}
        {scanning ? (
          <StatusNotice as="p" tone="loading" role="status">
            {interfaceCopy('正在打开相机…')}
          </StatusNotice>
        ) : (
          <>
            {nativeCodeScanner() && (
              <Button type="text" icon={<ScanLine size={20} />} onClick={() => void scan()}>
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
                  aria-label={interfaceCopy('二维码内容')}
                  placeholder={interfaceCopy('粘贴二维码内容或邀请链接')}
                  value={value}
                  rows={3}
                  maxLength={16000}
                  onChange={(event) => setValue(event.target.value)}
                />
                <Button type="text" htmlType="submit" disabled={!value.trim()}>
                  {interfaceCopy('继续')}
                </Button>
              </form>
            ) : (
              <Button type="text" onClick={() => setManual(true)}>
                {interfaceCopy('粘贴内容')}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function SystemScanButton({ camera = true }: { camera?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="text" icon={<ScanLine size={20} />} onClick={() => setOpen(true)}>
        {interfaceCopy(camera && nativeCodeScanner() ? '扫一扫' : '使用连接码')}
      </Button>
      {open && <SystemScanDialog open onClose={() => setOpen(false)} startCamera={camera} />}
    </>
  );
}
