import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  downloadAgentAttachment,
  getAgentAttachment,
  getAgentAttachmentTextWindow,
  retryAgentAttachmentParsing
} from '@keeco/shared/api/agentAttachments';
import { ApiError } from '@keeco/shared/api/errors';
import { MessageFileCard } from './MessageFileCard';
import { attachmentDisplayName, documentFormatOf } from './attachmentPresentation';
import {
  OfficeDocumentReferenceProvider,
  OfficePreviewDock,
  OfficePreviewProvider
} from '@keeco/plugins/builtin/office/client/OfficePreview';
import { invokeOffice } from '@keeco/plugins/builtin/office/client/api/office';

vi.mock('@keeco/plugins/builtin/office/client/api/office', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/plugins/builtin/office/client/api/office')>();
  return {
    ...actual,
    invokeOffice: vi.fn(),
    fetchOfficeCapabilities: vi.fn(async () => ({}))
  };
});

vi.mock('@keeco/shared/api/agentAttachments', () => ({
  getAgentAttachment: vi.fn(),
  getAgentAttachmentTextWindow: vi.fn(),
  downloadAgentAttachment: vi.fn(),
  retryAgentAttachmentParsing: vi.fn()
}));
// One pending-refresh test drives the poll with fake timers; they MUST be
// back on real time before later tests, or every polling wait (findBy*,
// waitFor) hangs forever.
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(getAgentAttachment).mockResolvedValue({
    id: 'file',
    name: 'office-aabbcc.pptx',
    preview: '班组管理\n交接流程',
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    sizeBytes: 28573,
    contentDigest: 'sha256:a',
    extractedCharacters: 10,
    truncated: false,
    status: 'ready',
    createdAt: ''
  });
  vi.mocked(downloadAgentAttachment).mockResolvedValue(undefined);
});

it('shows a previewable file card with direct download and more actions', async () => {
  render(<MessageFileCard attachmentId="file" fallbackName="下载 office-aabbcc.pptx" />);
  const file = await screen.findByRole('region', { name: '文件：班组管理.pptx' });
  expect(within(file).getByText('P')).toBeTruthy();
  expect(screen.getByText('PPTX · 28 KB')).toBeTruthy();
  const card = screen.getByRole('button', { name: '打开 班组管理.pptx' });
  expect(card.tagName).toBe('BUTTON');
  expect(card.getAttribute('type')).toBe('button');
  // A ready parse also offers the pinned full-text reader alongside the
  // download and the more-actions menu.
  expect(within(file).getAllByRole('button')).toHaveLength(4);
  expect(within(file).getByRole('button', { name: '读取全文 班组管理.pptx' })).toBeTruthy();
  expect(within(file).getByRole('button', { name: '下载 班组管理.pptx' })).toBeTruthy();
  expect(within(file).getByRole('button', { name: '更多文件操作 班组管理.pptx' })).toBeTruthy();
  expect(screen.queryByText('查看')).toBeNull();
  expect(screen.queryByText('下载', { exact: true })).toBeNull();
  expect(screen.queryByText('打开方式')).toBeNull();
});

it('shows when PPTX text came from the verified slide fallback', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValue({
    id: 'file',
    name: 'deck.pptx',
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    sizeBytes: 28573,
    contentDigest: 'sha256:a',
    extractedCharacters: 12,
    truncated: false,
    status: 'ready',
    parseDiagnostic: 'pptx_xml_text_fallback',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="deck.pptx" />);
  expect(await screen.findByText(/已用幻灯片文字回退/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '重新解析 deck.pptx' })).toBeNull();
});

it('shows when cropped PDF text is restricted to visible pages', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValue({
    id: 'file',
    name: 'report.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 28573,
    contentDigest: 'sha256:a',
    extractedCharacters: 12,
    truncated: false,
    status: 'ready',
    parseRoute: 'pdf_visible_crop_bbox',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="report.pdf" />);
  expect(await screen.findByText(/文字按可见页面提取/)).toBeTruthy();
});

it('opens the embedded document surface without navigating away', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'open')
      return { documentId: 'opened-document', version: 1, digest: 'sha256:' + 'a'.repeat(64) };
    throw new Error('offline');
  });
  render(
    <OfficePreviewProvider>
      <MessageFileCard attachmentId="file" fallbackName="deck.pptx" />
      <OfficePreviewDock />
    </OfficePreviewProvider>
  );
  await screen.findByRole('region', { name: '文件：班组管理.pptx' });
  fireEvent.click(screen.getByText('班组管理.pptx', { selector: 'strong' }));
  expect(await screen.findByRole('region', { name: '文档预览：班组管理.pptx' })).toBeTruthy();
  expect(invokeOffice).toHaveBeenCalledWith('open', { attachmentId: 'file' }, expect.any(String));
  expect(
    screen.getByRole('region', { name: '文档预览：班组管理.pptx' }).closest('button')
  ).toBeNull();
  expect(downloadAgentAttachment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '关闭文档预览' }));
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: '文档预览：班组管理.pptx' })).toBeNull()
  );
});

it('opens a known export as the original working document while downloading the exact exported attachment', async () => {
  vi.mocked(invokeOffice).mockRejectedValue(new Error('test read'));
  render(
    <OfficePreviewProvider>
      <OfficeDocumentReferenceProvider documentsByAttachment={{ file: 'office-original' }}>
        <MessageFileCard attachmentId="file" fallbackName="deck.pptx" />
      </OfficeDocumentReferenceProvider>
      <OfficePreviewDock />
    </OfficePreviewProvider>
  );
  await screen.findByRole('region', { name: '文件：班组管理.pptx' });
  fireEvent.click(screen.getByRole('button', { name: '打开 班组管理.pptx' }));
  await screen.findByRole('region', { name: '文档预览：班组管理.pptx' });
  expect(invokeOffice).toHaveBeenCalledWith('inspect', { documentId: 'office-original' });
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.some(([operation]) => operation === 'open' || operation === 'create')
  ).toBe(false);
  fireEvent.click(
    within(screen.getByRole('region', { name: '文件：班组管理.pptx' })).getByRole('button', {
      name: '下载 班组管理.pptx'
    })
  );
  await waitFor(() =>
    expect(downloadAgentAttachment).toHaveBeenCalledWith('file', '班组管理.pptx')
  );
});

it('does not carry an export association into a different collaboration view', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'open')
      return { documentId: 'opened-document', version: 1, digest: 'sha256:' + 'a'.repeat(64) };
    throw new Error('test read');
  });
  const view = (documentsByAttachment: Record<string, string>) => (
    <OfficePreviewProvider>
      <OfficeDocumentReferenceProvider documentsByAttachment={documentsByAttachment}>
        <MessageFileCard attachmentId="file" fallbackName="deck.pptx" />
      </OfficeDocumentReferenceProvider>
      <OfficePreviewDock />
    </OfficePreviewProvider>
  );
  const { rerender } = render(view({ file: 'first-collaboration-document' }));
  await screen.findByRole('region', { name: '文件：班组管理.pptx' });
  rerender(view({}));
  fireEvent.click(screen.getByRole('button', { name: '打开 班组管理.pptx' }));
  await screen.findByRole('region', { name: '文档预览：班组管理.pptx' });
  expect(invokeOffice).toHaveBeenCalledWith('open', { attachmentId: 'file' }, expect.any(String));
  expect(invokeOffice).not.toHaveBeenCalledWith('inspect', {
    documentId: 'first-collaboration-document'
  });
});

it('downloads non-previewable files on card click even without metadata and prevents double downloads', async () => {
  vi.mocked(getAgentAttachment).mockRejectedValue(new Error('offline'));
  let finish!: () => void;
  vi.mocked(downloadAgentAttachment).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  render(<MessageFileCard attachmentId="file" fallbackName="下载 report.zip" />);
  const button = screen.getByRole('button', { name: '下载 report.zip' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(downloadAgentAttachment).toHaveBeenCalledTimes(1);
  expect(downloadAgentAttachment).toHaveBeenCalledWith('file', 'report.zip');
  finish();
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'));
});

it('allows a failed fallback download to be retried from the same card', async () => {
  vi.mocked(getAgentAttachment).mockRejectedValue(new Error('offline'));
  vi.mocked(downloadAgentAttachment).mockRejectedValueOnce(new Error('network'));
  render(<MessageFileCard attachmentId="file" fallbackName="archive.zip" />);
  const card = screen.getByRole('button', { name: '下载 archive.zip' });
  fireEvent.click(card);
  expect((await screen.findByRole('alert')).textContent).toContain('文件下载失败');
  fireEvent.click(card);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(downloadAgentAttachment).toHaveBeenCalledTimes(2);
});

it('keeps the original downloadable and retries failed parsing in place', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'scan.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 10,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'failed',
    parseDiagnostic: 'unreadable',
    createdAt: ''
  });
  vi.mocked(retryAgentAttachmentParsing).mockResolvedValueOnce({
    id: 'file',
    name: 'scan.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 10,
    contentDigest: 'sha256:a',
    extractedCharacters: 12,
    truncated: false,
    status: 'ready',
    content: '恢复的文字',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="scan.pdf" />);
  expect(await screen.findByText('PDF · 10 B · 解析失败')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新解析 scan.pdf' }));
  await waitFor(() => expect(retryAgentAttachmentParsing).toHaveBeenCalledWith('file'));
  await waitFor(() => expect(screen.queryByText('PDF · 10 B · 解析失败')).toBeNull());
  expect(screen.getByRole('button', { name: '下载 scan.pdf' })).toBeTruthy();
});

it('shows original-only attachments as partially readable with a retry action', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'legacy.doc',
    mediaType: 'application/msword',
    sizeBytes: 11,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'partial',
    parseDiagnostic: 'original_only',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="legacy.doc" />);
  expect(await screen.findByText(/原件已保留，内容未解析/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新解析 legacy.doc' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '下载 legacy.doc' })).toBeTruthy();
});

it('distinguishes a PDF without extractable text from a parser failure', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'scan.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 120,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'partial',
    parseDiagnostic: 'text_unavailable',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="scan.pdf" />);
  expect(await screen.findByText(/原件已保留，未提取到文字/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新解析 scan.pdf' })).toBeTruthy();
});

it('shows that an oversized PDF text projection still allows page reading', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'long.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 120,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'partial',
    parseDiagnostic: 'text_extraction_limit',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="long.pdf" />);
  expect(await screen.findByText(/全文提取超出上限，可按页读取/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '打开 long.pdf' })).toBeTruthy();
});

it.each([
  ['text_unavailable', '全文文字不可用，可按结构读取'],
  ['text_extraction_failed', '全文提取失败，可按结构读取']
])('shows verified Office structure when %s', async (diagnostic, label) => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'blank.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 120,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'partial',
    parseDiagnostic: diagnostic,
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="blank.docx" />);
  expect(await screen.findByText(new RegExp(label))).toBeTruthy();
  expect(screen.getByRole('button', { name: '打开 blank.docx' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新解析 blank.docx' })).toBeTruthy();
});

it('identifies an unavailable parser while keeping the original downloadable', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'report.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 120,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'failed',
    parseDiagnostic: 'parser_unavailable',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="report.pdf" />);
  expect(await screen.findByText(/解析器暂不可用/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '下载 report.pdf' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新解析 report.pdf' })).toBeTruthy();
});

it('refreshes a pending attachment after background parsing completes', async () => {
  vi.useFakeTimers();
  const base = {
    id: 'file',
    name: 'scan.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 10,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    createdAt: ''
  };
  vi.mocked(getAgentAttachment)
    .mockResolvedValueOnce({ ...base, status: 'pending' })
    .mockResolvedValueOnce({ ...base, status: 'ready', content: 'parsed' });
  render(<MessageFileCard attachmentId="file" fallbackName="scan.pdf" />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText('PDF · 10 B · 待解析')).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(getAgentAttachment).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('PDF · 10 B · 待解析')).toBeNull();
});

// ---- Full-text reader (G5: same content digest + same parse version) --------------------

const READER_PIN_KEY = 'keeco.attachment.reader.file';

function readerWindow(overrides: {
  offset: number;
  nextOffset: number;
  content: string;
  contentDigest?: string;
  parseDigest?: string;
  extractedCharacters?: number;
  sourceTruncated?: boolean;
}) {
  return {
    id: 'file',
    contentDigest: overrides.contentDigest ?? 'sha256:c1',
    parseDigest: overrides.parseDigest ?? 'sha256:p1',
    parseStatus: 'ready' as const,
    extractedCharacters: overrides.extractedCharacters ?? 25_000,
    storedCharacters: overrides.extractedCharacters ?? 25_000,
    sourceTruncated: overrides.sourceTruncated ?? false,
    offset: overrides.offset,
    nextOffset: overrides.nextOffset,
    content: overrides.content
  };
}

it('reads the full text in pinned windows and persists the position for resume', async () => {
  vi.mocked(getAgentAttachmentTextWindow)
    .mockResolvedValueOnce(
      readerWindow({ offset: 0, nextOffset: 20_000, content: 'A'.repeat(20_000) })
    )
    .mockResolvedValueOnce(
      readerWindow({ offset: 20_000, nextOffset: 0, content: 'B'.repeat(5_000) })
    );
  render(<MessageFileCard attachmentId="file" fallbackName="deck.pptx" />);
  fireEvent.click(await screen.findByRole('button', { name: '读取全文 班组管理.pptx' }));
  expect(await screen.findByRole('region', { name: '全文：班组管理.pptx' })).toBeTruthy();
  // First read is unpinned: empty digests, position 0.
  expect(getAgentAttachmentTextWindow).toHaveBeenCalledWith('file', '', '', 0);
  expect(await screen.findByText('已读 20000 / 共 25000 字符')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '继续读取' }));
  await waitFor(() =>
    expect(getAgentAttachmentTextWindow).toHaveBeenLastCalledWith(
      'file',
      'sha256:c1',
      'sha256:p1',
      20_000
    )
  );
  // The end is signalled by nextOffset 0 — no further page offered.
  await waitFor(() => expect(screen.queryByRole('button', { name: '继续读取' })).toBeNull());
  expect(screen.getByText('已读 25000 / 共 25000 字符')).toBeTruthy();
  // The pin carries the last window's position plus its digests: a refresh
  // resumes the SAME content and parse version from the SAME position.
  expect(sessionStorage.getItem(READER_PIN_KEY)).toBe(
    JSON.stringify({ offset: 20_000, contentDigest: 'sha256:c1', parseDigest: 'sha256:p1' })
  );
});

it('resumes a reopened reader from the stored pin, not from offset 0', async () => {
  sessionStorage.setItem(
    READER_PIN_KEY,
    JSON.stringify({ offset: 20_000, contentDigest: 'sha256:c1', parseDigest: 'sha256:p1' })
  );
  vi.mocked(getAgentAttachmentTextWindow).mockResolvedValue(
    readerWindow({ offset: 20_000, nextOffset: 0, content: 'tail' })
  );
  render(<MessageFileCard attachmentId="file" fallbackName="deck.pptx" />);
  fireEvent.click(await screen.findByRole('button', { name: '读取全文 班组管理.pptx' }));
  expect(await screen.findByText('tail')).toBeTruthy();
  expect(getAgentAttachmentTextWindow).toHaveBeenCalledWith(
    'file',
    'sha256:c1',
    'sha256:p1',
    20_000
  );
});

it.each([
  ['attachment_content_changed', '文件内容已更新'],
  ['attachment_parse_changed', '文件解析版本已更新']
])('reports an honest %s conflict and re-reads on demand', async (code, message) => {
  sessionStorage.setItem(
    READER_PIN_KEY,
    JSON.stringify({ offset: 20_000, contentDigest: 'sha256:c1', parseDigest: 'sha256:p1' })
  );
  vi.mocked(getAgentAttachmentTextWindow)
    .mockRejectedValueOnce(new ApiError(409, '版本已变更', { error: { code, message: 'x' } }))
    .mockResolvedValueOnce(
      readerWindow({
        offset: 0,
        nextOffset: 0,
        content: 'fresh',
        contentDigest: 'sha256:c2',
        parseDigest: 'sha256:p2',
        extractedCharacters: 5
      })
    );
  render(<MessageFileCard attachmentId="file" fallbackName="deck.pptx" />);
  fireEvent.click(await screen.findByRole('button', { name: '读取全文 班组管理.pptx' }));
  expect(await screen.findByText(new RegExp(message))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '按当前版本重新读取' }));
  expect(await screen.findByText('fresh')).toBeTruthy();
  // The re-pin drops the stored version and starts unpinned from 0.
  expect(getAgentAttachmentTextWindow).toHaveBeenLastCalledWith('file', '', '', 0);
  expect(JSON.parse(sessionStorage.getItem(READER_PIN_KEY) ?? '{}')).toEqual({
    offset: 0,
    contentDigest: 'sha256:c2',
    parseDigest: 'sha256:p2'
  });
});

it('surfaces a failed read honestly and retries the same window', async () => {
  vi.mocked(getAgentAttachmentTextWindow)
    .mockRejectedValueOnce(new ApiError(500, 'boom'))
    .mockResolvedValueOnce(readerWindow({ offset: 0, nextOffset: 0, content: 'recovered' }));
  render(<MessageFileCard attachmentId="file" fallbackName="deck.pptx" />);
  fireEvent.click(await screen.findByRole('button', { name: '读取全文 班组管理.pptx' }));
  expect(await screen.findByText('全文读取失败，请重试。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('recovered')).toBeTruthy();
});

it('keeps the full-text reader off attachments without a ready parse', async () => {
  vi.mocked(getAgentAttachment).mockResolvedValueOnce({
    id: 'file',
    name: 'scan.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 10,
    contentDigest: 'sha256:a',
    extractedCharacters: 0,
    truncated: false,
    status: 'pending',
    createdAt: ''
  });
  render(<MessageFileCard attachmentId="file" fallbackName="scan.pdf" />);
  expect(await screen.findByText('PDF · 10 B · 待解析')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '读取全文 scan.pdf' })).toBeNull();
});

it('does not expose opaque legacy IDs as filenames or invent unavailable metadata', () => {
  expect(attachmentDisplayName(undefined, '下载 office-123abc.pptx')).toBe('演示文稿.pptx');
  expect(attachmentDisplayName({ name: 'office-abcd.pptx', preview: '[Slide 1]\n标题' }, '')).toBe(
    '演示文稿.pptx'
  );
  expect(attachmentDisplayName({ name: 'Quarterly report.pptx' }, '')).toBe(
    'Quarterly report.pptx'
  );
});

it('treats legacy Office binaries as the native editable format', () => {
  expect(documentFormatOf('论文.doc', 'application/msword')).toBe('docx');
  expect(documentFormatOf('台账.xls', 'application/vnd.ms-excel')).toBe('xlsx');
  expect(documentFormatOf('deck.ppt')).toBe('pptx');
  expect(documentFormatOf('notes.docm')).toBe('docx');
  expect(documentFormatOf('archive.zip')).toBe('other');
});
