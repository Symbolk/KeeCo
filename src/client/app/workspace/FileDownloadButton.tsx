import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { invokeOffice } from '../../shared/api/office';
import { downloadAgentAttachment } from '../../shared/api/agentAttachments';
import { createClientCorrelationToken } from '../../shared/api/idempotency';
import type { FileEntry } from './FileEntries';

export async function downloadFileEntry(entry: FileEntry) {
  if (entry.kind === 'document') {
    const result = await invokeOffice(
      'export',
      { documentId: entry.id },
      createClientCorrelationToken()
    );
    if (!result.attachmentId) throw new Error('文件导出失败');
    await downloadAgentAttachment(result.attachmentId, entry.name);
  } else await downloadAgentAttachment(entry.id, entry.name);
}

/** What a batch download actually delivered (E-06). Documents are composed
 *  into one zip archive; attachments come down one by one; a file that failed
 *  is reported by name with its sanitized reason — never dropped silently. */
export interface BatchDownloadReport {
  exported: number;
  attachments: number;
  failed: Array<{ name: string; message: string }>;
}

/** The service composes at most 20 documents per archive; a larger selection
 *  is refused up front instead of being truncated dishonestly. */
const MAX_BATCH_DOCUMENTS = 20;

export async function downloadFileEntries(entries: FileEntry[]): Promise<BatchDownloadReport> {
  const documents = entries.filter((entry) => entry.kind === 'document');
  const attachments = entries.filter((entry) => entry.kind === 'attachment');
  const report: BatchDownloadReport = { exported: 0, attachments: 0, failed: [] };
  for (const entry of attachments) {
    await downloadAgentAttachment(entry.id, entry.name);
    report.attachments += 1;
  }
  if (documents.length === 1) {
    await downloadFileEntry(documents[0]!);
    report.exported = 1;
    return report;
  }
  if (documents.length > MAX_BATCH_DOCUMENTS)
    throw new Error(`一次最多批量导出 ${MAX_BATCH_DOCUMENTS} 个文档`);
  if (documents.length) {
    const result = await invokeOffice(
      'exportbatch',
      { items: documents.map((entry) => ({ documentId: entry.id })) },
      createClientCorrelationToken()
    );
    if (!result.attachmentId) throw new Error('批量导出失败');
    const batch = result.result?.batch;
    if (!batch) throw new Error('批量导出失败');
    const namesById = new Map(documents.map((entry) => [entry.id, entry.name]));
    for (const item of batch.items)
      if (item.status === 'failed')
        report.failed.push({
          name: namesById.get(item.documentId) ?? item.documentId,
          message: item.message ?? '导出失败'
        });
    report.exported = batch.exported;
    // A zip holding only manifest.json is noise: when every document failed,
    // the failure report is the honest delivery.
    if (report.exported > 0) await downloadAgentAttachment(result.attachmentId, result.name);
  }
  return report;
}
export function FileDownloadButton({ entry }: { entry: FileEntry }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <>
      <Button
        type="text"
        aria-label={entry.kind === 'attachment' ? '下载附件' : '下载文件'}
        title="下载文件"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError('');
          void downloadFileEntry(entry)
            .catch(() => setError('文件下载失败，请重试。'))
            .finally(() => setBusy(false));
        }}
      >
        <Download size={16} />
      </Button>
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
