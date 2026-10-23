import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { invokeOffice } from '../../shared/api/office';
import { downloadAgentAttachment } from '../../shared/api/agentAttachments';
import type { FileEntry } from './FileEntries';

export async function downloadFileEntry(entry: FileEntry) {
  if (entry.kind === 'document') {
    const result = await invokeOffice('export', { documentId: entry.id });
    if (!result.attachmentId) throw new Error(interfaceCopy('文件导出失败'));
    await downloadAgentAttachment(result.attachmentId, entry.name);
  } else await downloadAgentAttachment(entry.id, entry.name);
}
export function FileDownloadButton({ entry }: { entry: FileEntry }) {
  useInterfaceLanguage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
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
          setBusy(true);
          setError('');
          void downloadFileEntry(entry)
            .catch(() => setError(interfaceCopy('文件下载失败，请重试。')))
            .finally(() => setBusy(false));
        }}
      >
        <Download size={16} />
      </Button>
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
