import { afterEach, expect, it, vi } from 'vitest';
import { downloadFileEntries } from './FileDownloadButton';
import type { FileEntry } from './FileEntries';

/**
 * E-06 批量下载：a multi-selection downloads as one zip archive composed by
 * the office exportbatch operation, attachments come down directly, and a
 * file that failed is reported by name — never silently dropped.
 */

const office = vi.hoisted(() => ({ invoke: vi.fn() }));
const attachments = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('../../shared/api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/api/office')>()),
  invokeOffice: office.invoke
}));
vi.mock('../../shared/api/agentAttachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/api/agentAttachments')>()),
  downloadAgentAttachment: attachments.download
}));
afterEach(() => {
  vi.resetAllMocks();
});

function documentEntry(id: string, name: string): FileEntry {
  return {
    id,
    name,
    kind: 'document',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 100,
    version: 1,
    updatedAt: ''
  };
}
function attachmentEntry(id: string, name: string): FileEntry {
  return {
    id,
    name,
    kind: 'attachment',
    mediaType: 'image/png',
    sizeBytes: 50,
    version: null,
    updatedAt: ''
  };
}
const batch = (items: Array<Record<string, unknown>>) => ({
  kind: 'office-export-batch',
  requested: items.length,
  exported: items.filter((item) => item['status'] === 'ok').length,
  failed: items.filter((item) => item['status'] === 'failed').length,
  items
});

it('composes selected documents into one archive and downloads it once', async () => {
  office.invoke.mockResolvedValueOnce({
    attachmentId: 'office-export-batch-abc',
    name: '批量导出-2-2.zip',
    result: {
      batch: batch([
        { documentId: 'doc-1', status: 'ok', file: '甲.docx' },
        { documentId: 'doc-2', status: 'ok', file: '乙.pptx' }
      ])
    }
  });
  const report = await downloadFileEntries([
    documentEntry('doc-1', '甲.docx'),
    documentEntry('doc-2', '乙.pptx')
  ]);
  expect(office.invoke).toHaveBeenCalledTimes(1);
  expect(office.invoke.mock.calls[0]!.slice(0, 2)).toEqual([
    'exportbatch',
    { items: [{ documentId: 'doc-1' }, { documentId: 'doc-2' }] }
  ]);
  expect(attachments.download).toHaveBeenCalledWith('office-export-batch-abc', '批量导出-2-2.zip');
  expect(report).toEqual({ exported: 2, attachments: 0, failed: [] });
});

it('downloads attachments directly; one lone document keeps the direct export path', async () => {
  office.invoke.mockResolvedValueOnce({
    attachmentId: 'office-export-lone',
    name: '甲.docx',
    result: {}
  });
  const report = await downloadFileEntries([
    attachmentEntry('att-1', '图一.png'),
    documentEntry('doc-1', '甲.docx'),
    attachmentEntry('att-2', '图二.png')
  ]);
  expect(office.invoke.mock.calls[0]!.slice(0, 2)).toEqual(['export', { documentId: 'doc-1' }]);
  expect(attachments.download).toHaveBeenCalledTimes(3);
  expect(attachments.download).toHaveBeenNthCalledWith(1, 'att-1', '图一.png');
  expect(attachments.download).toHaveBeenNthCalledWith(2, 'att-2', '图二.png');
  // The single document exports natively (entry name), not as a zip of one.
  expect(attachments.download).toHaveBeenNthCalledWith(3, 'office-export-lone', '甲.docx');
  expect(report).toEqual({ exported: 1, attachments: 2, failed: [] });
});

it('reports failed files by name from the manifest and still downloads the rest', async () => {
  office.invoke.mockResolvedValueOnce({
    attachmentId: 'office-export-batch-partial',
    name: '批量导出-1-2.zip',
    result: {
      batch: batch([
        { documentId: 'doc-1', status: 'ok', file: '甲.docx' },
        {
          documentId: 'doc-x',
          status: 'failed',
          code: 'not_found',
          message: 'office: document or proposal not found'
        }
      ])
    }
  });
  const report = await downloadFileEntries([
    documentEntry('doc-1', '甲.docx'),
    documentEntry('doc-x', '已删除.docx')
  ]);
  expect(report.exported).toBe(1);
  expect(report.failed).toEqual([
    { name: '已删除.docx', message: 'office: document or proposal not found' }
  ]);
  expect(attachments.download).toHaveBeenCalledWith(
    'office-export-batch-partial',
    '批量导出-1-2.zip'
  );
});

it('skips the archive when every document failed', async () => {
  office.invoke.mockResolvedValueOnce({
    attachmentId: 'office-export-batch-none',
    name: '批量导出-0-2.zip',
    result: {
      batch: batch([
        {
          documentId: 'doc-x',
          status: 'failed',
          code: 'version_conflict',
          message: 'office: conflicting document changes'
        },
        {
          documentId: 'doc-y',
          status: 'failed',
          code: 'not_found',
          message: 'office: document or proposal not found'
        }
      ])
    }
  });
  const report = await downloadFileEntries([
    documentEntry('doc-x', '过期.docx'),
    documentEntry('doc-y', '已删除.docx')
  ]);
  expect(report.exported).toBe(0);
  expect(report.failed).toEqual([
    { name: '过期.docx', message: 'office: conflicting document changes' },
    { name: '已删除.docx', message: 'office: document or proposal not found' }
  ]);
  expect(attachments.download).not.toHaveBeenCalled();
});

it('refuses more than 20 documents instead of truncating the selection', async () => {
  const many = Array.from({ length: 21 }, (_value, index) =>
    documentEntry(`doc-${index}`, `文件${index}.docx`)
  );
  await expect(downloadFileEntries(many)).rejects.toThrow('一次最多批量导出 20 个文档');
  expect(office.invoke).not.toHaveBeenCalled();
});

it('a single document stays on the direct export path (no archive)', async () => {
  office.invoke.mockResolvedValueOnce({
    attachmentId: 'office-export-single',
    name: '甲.docx',
    result: {}
  });
  const report = await downloadFileEntries([documentEntry('doc-1', '甲.docx')]);
  expect(office.invoke.mock.calls[0]!.slice(0, 2)).toEqual(['export', { documentId: 'doc-1' }]);
  expect(attachments.download).toHaveBeenCalledWith('office-export-single', '甲.docx');
  expect(report).toEqual({ exported: 1, attachments: 0, failed: [] });
});

it('surfaces a missing attachment id as a failure instead of a silent no-op', async () => {
  office.invoke.mockResolvedValueOnce({ result: { batch: batch([]) } });
  await expect(
    downloadFileEntries([documentEntry('doc-1', '甲.docx'), documentEntry('doc-2', '乙.docx')])
  ).rejects.toThrow('批量导出失败');
  expect(attachments.download).not.toHaveBeenCalled();
});
