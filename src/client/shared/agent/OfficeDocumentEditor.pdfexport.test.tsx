import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { downloadOfficeAttachment, invokeOffice, type OfficeDocument } from '../api/office';
import { selectOption } from '../test/selectOption';
import { OfficeDocumentEditor } from './OfficeDocumentEditor';

vi.mock('../api/office', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/office')>();
  return {
    ...actual,
    invokeOffice: vi.fn(),
    fetchOfficeCapabilities: vi.fn(async () => ({})),
    listOfficeProposals: vi.fn(async () => []),
    downloadOfficeAttachment: vi.fn(async () => undefined)
  };
});

/** D-05 选范围和页面设置: the 下载 PDF button opens an options dialog whose
 *  empty fields mean "not set" (option-free full export), whose fields are
 *  scoped per format like the server rules them, and whose receipt echo is
 *  confirmed back to the user with names, not ids. */

const version = (format: 'docx' | 'xlsx' | 'pptx'): OfficeDocument => ({
  documentId: 'doc',
  version: 1,
  digest: 'd1',
  format,
  name: `选项导出.${format}`,
  result: {
    inspect:
      format === 'xlsx'
        ? {
            kind: 'xlsx',
            sheets: [
              { sheetId: 's1', name: '数据', rowCount: 1, cells: [] },
              { sheetId: 's2', name: '汇总', rowCount: 1, cells: [] }
            ]
          }
        : format === 'pptx'
          ? { kind: 'pptx', slides: [] }
          : {
              kind: 'docx',
              blocks: [{ blockId: 'p1', type: 'paragraph', text: '正文', editable: true }]
            }
  }
});

/** The receipt's honest echo: what the renderer actually applied. */
const receipt = (
  format: 'docx' | 'xlsx' | 'pptx',
  pdfOptions: Record<string, unknown>
): OfficeDocument => ({
  ...version(format),
  attachmentId: 'att-pdf',
  name: `选项导出.pdf`,
  pdf: { pageCount: 2, substitutedFonts: [], pdfOptions }
});

async function openDialog(format: 'docx' | 'xlsx' | 'pptx') {
  render(<OfficeDocumentEditor documentId="doc" name={`选项导出.${format}`} onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '下载 PDF' }));
  await screen.findByRole('button', { name: '导出 PDF' });
}

function exportInput(): Record<string, unknown> {
  const call = vi.mocked(invokeOffice).mock.calls.find(([operation]) => operation === 'export')!;
  return call[1] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

it('sends a Word page range with landscape paper and explicit margins', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export')
      return receipt('docx', {
        pageRange: { from: 2, to: 3, total: 3 },
        orientation: 'landscape',
        marginsPt: { top: 28.35, right: 34.02, bottom: 28.35, left: 34.02 }
      });
    return version('docx');
  });
  await openDialog('docx');
  fireEvent.change(screen.getByLabelText('页码起点'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('页码终点'), { target: { value: '3' } });
  await selectOption(screen.getByRole('combobox', { name: '纸张方向' }), '横向');
  fireEvent.change(screen.getByLabelText('页边距上'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('页边距右'), { target: { value: '12' } });
  fireEvent.change(screen.getByLabelText('页边距下'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('页边距左'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }));
  await waitFor(() => expect(downloadOfficeAttachment).toHaveBeenCalledTimes(1));
  expect(exportInput()).toMatchObject({
    documentId: 'doc',
    targetFormat: 'pdf',
    options: {
      pageRange: { from: 2, to: 3 },
      orientation: 'landscape',
      margins: { top: 10, right: 12, bottom: 10, left: 12 }
    }
  });
  // The receipt's echo is confirmed with the renderer's honest total and the
  // margins folded back to millimeters.
  const notice = await screen.findByRole('region', { name: '导出字体替代' });
  expect(notice.textContent).toContain('第 2–3 页（文档共 3 页）');
  expect(notice.textContent).toContain('横向纸张');
  expect(notice.textContent).toContain('边距 上10/右12/下10/左12 毫米');
});

it('exports everything option-free when the dialog is left empty', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export')
      return { ...version('docx'), attachmentId: 'att-full', name: '选项导出.pdf' };
    return version('docx');
  });
  await openDialog('docx');
  fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }));
  await waitFor(() => expect(downloadOfficeAttachment).toHaveBeenCalledTimes(1));
  expect(exportInput()).toMatchObject({ documentId: 'doc', targetFormat: 'pdf' });
  expect('options' in exportInput()).toBe(false);
});

it('scopes a presentation to visible slide positions only', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export') return receipt('pptx', { pageRange: { from: 2, to: 2, total: 4 } });
    return version('pptx');
  });
  await openDialog('pptx');
  // Slide geometry is the deck's own: no orientation or margin overrides.
  expect(screen.queryByRole('combobox', { name: '纸张方向' })).toBeNull();
  expect(screen.queryByLabelText('页边距上')).toBeNull();
  fireEvent.change(screen.getByLabelText('页码起点'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('页码终点'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }));
  await waitFor(() => expect(downloadOfficeAttachment).toHaveBeenCalledTimes(1));
  expect(exportInput()['options']).toEqual({ pageRange: { from: 2, to: 2 } });
  const notice = await screen.findByRole('region', { name: '导出字体替代' });
  expect(notice.textContent).toContain('第 2–2 张（共 4 张可见幻灯片）');
});

it('selects spreadsheet sheets by name and keeps paper overrides', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export')
      return receipt('xlsx', { sheetIds: ['s2'], orientation: 'landscape' });
    return version('xlsx');
  });
  await openDialog('xlsx');
  // Spreadsheets select sheets, not page ranges.
  expect(screen.queryByLabelText('页码起点')).toBeNull();
  await selectOption(screen.getByRole('combobox', { name: '导出工作表' }), '汇总');
  await selectOption(screen.getByRole('combobox', { name: '纸张方向' }), '横向');
  fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }));
  await waitFor(() => expect(downloadOfficeAttachment).toHaveBeenCalledTimes(1));
  expect(exportInput()['options']).toEqual({ sheetIds: ['s2'], orientation: 'landscape' });
  // The echo maps sheet ids back to their names for the user.
  const notice = await screen.findByRole('region', { name: '导出字体替代' });
  expect(notice.textContent).toContain('工作表 汇总');
});

it('refuses malformed ranges and margins before any request', async () => {
  vi.mocked(invokeOffice).mockImplementation(async () => version('docx'));
  await openDialog('docx');
  const submit = screen.getByRole('button', { name: '导出 PDF' });
  fireEvent.change(screen.getByLabelText('页码起点'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('页码终点'), { target: { value: '2' } });
  expect(submit.hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('页码范围需为从 1 起的整数，且起点页 ≤ 终点页。')).toBeTruthy();

  fireEvent.change(screen.getByLabelText('页码起点'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('页码终点'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('页边距上'), { target: { value: '10' } });
  expect(submit.hasAttribute('disabled')).toBe(true);
  expect(
    screen.getByText('页边距需四边同时填写（5–50 毫米），或全部留空沿用文档设置。')
  ).toBeTruthy();

  fireEvent.change(screen.getByLabelText('页边距右'), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText('页边距下'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('页边距左'), { target: { value: '10' } });
  expect(submit.hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('页边距每边需在 5–50 毫米之间。')).toBeTruthy();

  // Nothing was dispatched while the fields were invalid.
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'export')
  ).toHaveLength(0);
  // Healing the fields re-enables the export.
  fireEvent.change(screen.getByLabelText('页边距右'), { target: { value: '12' } });
  expect(submit.hasAttribute('disabled')).toBe(false);
});
