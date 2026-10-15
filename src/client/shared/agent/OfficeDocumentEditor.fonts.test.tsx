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

// One styled paragraph whose single run carries a family no host has.
const version = (revision: number): OfficeDocument => ({
  documentId: 'doc',
  name: '字体替代.docx',
  version: revision,
  digest: String(revision).repeat(64),
  format: 'docx',
  result: {
    inspect: {
      kind: 'docx',
      editable: true,
      blocks: [
        {
          blockId: 'p2',
          type: 'paragraph',
          text: '前CN后正文',
          editable: true,
          format: { fontEa: 'KeeCo缺字替代体' },
          runs: [{ text: '前CN后正文', format: { fontEa: 'KeeCo缺字替代体' } }]
        }
      ]
    }
  }
});
const exportReceipt = (revision: number, substituted: string[]): OfficeDocument => ({
  ...version(revision),
  attachmentId: `att-${substituted.length}`,
  name: '字体替代.pdf',
  pdf: {
    pageCount: 1,
    substitutedFonts: substituted,
    availableFonts: ['黑体', 'Arial']
  }
});

let current = version(1);
let exportsServed = 0;

beforeEach(() => {
  current = version(1);
  exportsServed = 0;
  vi.clearAllMocks();
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'open') return version(1);
    if (operation === 'transact') {
      current = version(2);
      return current;
    }
    if (operation === 'export') {
      // First export reports the missing family; the re-export after the
      // substitution is applied exports clean.
      exportsServed += 1;
      return exportsServed === 1 ? exportReceipt(1, ['KeeCo缺字替代体']) : exportReceipt(2, []);
    }
    return current;
  });
});
afterEach(cleanup);

it('surfaces substituted fonts after a PDF export and writes the chosen family back before re-exporting', async () => {
  render(<OfficeDocumentEditor documentId="doc" name="字体替代.docx" onClose={() => {}} />);

  // No panel before any export.
  expect(screen.queryByRole('region', { name: '导出字体替代' })).toBeNull();

  fireEvent.click(await screen.findByRole('button', { name: '下载 PDF' }));
  // The button opens the D-05 options dialog; a full export is one more click.
  fireEvent.click(await screen.findByRole('button', { name: '导出 PDF' }));
  await waitFor(() =>
    expect(downloadOfficeAttachment).toHaveBeenCalledExactlyOnceWith('att-1', '字体替代.pdf')
  );

  const panel = screen.getByRole('region', { name: '导出字体替代' });
  expect(panel.textContent).toContain('KeeCo缺字替代体');
  expect(panel.textContent).toContain('1 页');
  const apply = screen.getByRole('button', { name: '应用替代字体并重新导出' });
  expect(apply.hasAttribute('disabled')).toBe(true);

  await selectOption(screen.getByRole('combobox', { name: '替代字体：KeeCo缺字替代体' }), '黑体');
  expect(apply.hasAttribute('disabled')).toBe(false);
  fireEvent.click(apply);

  // The staged save carries one scalar setRunStyle over the whole run, then
  // the export repeats against the new revision and reports no substitution.
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        documentId: 'doc',
        commands: [{ type: 'setRunStyle', blockId: 'p2', start: 0, count: 6, fontEa: '黑体' }]
      }),
      expect.any(String)
    )
  );
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'export',
      expect.objectContaining({ documentId: 'doc', targetFormat: 'pdf' }),
      expect.any(String)
    )
  );
  await waitFor(() => expect(screen.queryByRole('region', { name: '导出字体替代' })).toBeNull());
  expect(downloadOfficeAttachment).toHaveBeenCalledTimes(2);
});

it('keeps the substitution notice dismissible without touching the document', async () => {
  render(<OfficeDocumentEditor documentId="doc" name="字体替代.docx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '下载 PDF' }));
  // Same two-click flow: the options dialog opens first, a full export follows.
  fireEvent.click(await screen.findByRole('button', { name: '导出 PDF' }));
  await waitFor(() => expect(screen.getByRole('region', { name: '导出字体替代' })).toBeTruthy());

  fireEvent.click(screen.getByRole('button', { name: '知道了' }));
  expect(screen.queryByRole('region', { name: '导出字体替代' })).toBeNull();
  expect(invokeOffice).not.toHaveBeenCalledWith('transact', expect.anything(), expect.anything());
});
