import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Download, ImageDown } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { invokeOffice } from '../../shared/api/office';
import { downloadAgentAttachment } from '../../shared/api/agentAttachments';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import type { FileEntry } from './FileEntries';
import { mobileDeviceCapabilities, performMobileDeviceAction } from '../../shared/api/mobileDevice';

export async function downloadFileEntry(entry: FileEntry, signal?: AbortSignal) {
  if (entry.kind === 'document') {
    const result = await invokeOffice('export', { documentId: entry.id });
    if (!result.attachmentId) throw new Error(interfaceCopy('文件导出失败'));
    if (hasMobileNativeCarrier())
      await performMobileDeviceAction('file.export', { attachmentId: result.attachmentId }, signal);
    else await downloadAgentAttachment(result.attachmentId, entry.name);
  } else if (hasMobileNativeCarrier())
    await performMobileDeviceAction('file.export', { attachmentId: entry.id }, signal);
  else await downloadAgentAttachment(entry.id, entry.name);
}
export function FileDownloadButton({
  entry,
  download
}: {
  entry: FileEntry;
  download?: (signal?: AbortSignal) => Promise<void>;
}) {
  useInterfaceLanguage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [canSave, setCanSave] = useState(false);
  const [notice, setNotice] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setCanSave(false);
    setBusy(false);
    setError('');
    setNotice('');
    if (!download && entry.kind === 'attachment' && entry.mediaType?.startsWith('image/')) {
      void mobileDeviceCapabilities(controller.signal)
        .then((actions) => {
          if (!controller.signal.aborted) setCanSave(actions.includes('photo.save'));
        })
        .catch(() => undefined);
    }
    return () => {
      controller.abort();
      operation.current?.abort();
      operation.current = null;
    };
  }, [entry.id, entry.kind, entry.mediaType, download]);
  return (
    <>
      <Button
        type="text"
        aria-label={
          entry.kind === 'attachment' ? interfaceCopy('下载附件') : interfaceCopy('下载文件')
        }
        title={interfaceCopy('下载文件')}
        disabled={busy}
        onClick={() => {
          if (operation.current) return;
          const controller = new AbortController();
          operation.current = controller;
          setBusy(true);
          setError('');
          setNotice('');
          void (
            download ? download(controller.signal) : downloadFileEntry(entry, controller.signal)
          )
            .catch((failure) => {
              if (!controller.signal.aborted)
                setError(
                  failure instanceof Error
                    ? failure.message
                    : interfaceCopy('文件下载失败，请重试。')
                );
            })
            .finally(() => {
              if (operation.current === controller) operation.current = null;
              if (!controller.signal.aborted) setBusy(false);
            });
        }}
      >
        <Download size={16} />
      </Button>
      {canSave ? (
        <Button
          type="text"
          disabled={busy}
          aria-label={interfaceCopy('保存到相册')}
          onClick={() => {
            if (operation.current) return;
            const controller = new AbortController();
            operation.current = controller;
            setBusy(true);
            setError('');
            setNotice('');
            void performMobileDeviceAction(
              'photo.save',
              { attachmentId: entry.id },
              controller.signal
            )
              .then((result) => {
                if (!controller.signal.aborted && result.status === 'completed')
                  setNotice(interfaceCopy('已保存到相册'));
              })
              .catch((failure) => {
                if (!controller.signal.aborted)
                  setError(
                    failure instanceof Error ? failure.message : interfaceCopy('保存失败，请重试。')
                  );
              })
              .finally(() => {
                if (operation.current === controller) operation.current = null;
                if (!controller.signal.aborted) setBusy(false);
              });
          }}
        >
          <ImageDown size={16} />
          {interfaceCopy('保存到相册')}
        </Button>
      ) : null}
      {notice ? <span role="status">{notice}</span> : null}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
