import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfficeReadOnlyPreview } from './OfficeReadOnlyPreview';
import { invokeOffice } from '@keeco/plugins/builtin/office/client/api/office';
import { type OfficeDocument } from '@keeco/shared/api/types/office';

vi.mock('@keeco/plugins/builtin/office/client/api/office', async (original) => ({
  ...(await original<typeof import('@keeco/plugins/builtin/office/client/api/office')>()),
  invokeOffice: vi.fn()
}));
const base: OfficeDocument = {
  documentId: 'document-a',
  version: 1,
  digest: 'a'.repeat(64),
  format: 'text'
};
afterEach(cleanup);
beforeEach(() => {
  vi.mocked(invokeOffice).mockReset();
});

it('reads paginated source without an editor or any mutation request', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) => ({
    ...base,
    result: {
      inspect: input.sourceOffset
        ? { text: '第二页', partial: false, startCharacter: 3, nextCharacter: 6, characterCount: 6 }
        : { text: '第一页', partial: true, startCharacter: 0, nextCharacter: 3, characterCount: 6 }
    }
  }));
  const { container } = render(
    <OfficeReadOnlyPreview name="notes.txt" documentId={base.documentId} />
  );
  await screen.findByText('第一页');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第二页');
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  await screen.findByText('第一页');
  fireEvent.keyDown(container, { key: 's', metaKey: true });
  expect(container.querySelector('textarea,[contenteditable="true"],.monaco-editor')).toBeNull();
  expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
  expect(invokeOffice).toHaveBeenCalledTimes(3);
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

it('reads Word paragraphs and tables without opening a mutable session', async () => {
  vi.mocked(invokeOffice).mockResolvedValue({
    ...base,
    format: 'docx',
    result: {
      inspect: {
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '正文内容' },
          {
            blockId: 't1',
            type: 'table',
            cells: [
              {
                row: 0,
                column: 0,
                rowSpan: 1,
                columnSpan: 1,
                children: [{ type: 'paragraph', blockId: 'p2' }]
              }
            ]
          },
          { blockId: 'p2', type: 'paragraph', text: '表格内容' }
        ]
      }
    }
  });
  render(<OfficeReadOnlyPreview name="notes.docx" documentId={base.documentId} />);
  await screen.findByText('正文内容');
  expect(screen.getByRole('cell').textContent).toBe('表格内容');
  expect(screen.getAllByText('表格内容')).toHaveLength(1);
  expect(invokeOffice).toHaveBeenCalledTimes(1);
});

it('only exposes delivery when the surrounding file flow opts in', async () => {
  vi.mocked(invokeOffice).mockResolvedValue({
    ...base,
    result: { inspect: { text: '材料正文', partial: false, startCharacter: 0 } }
  });
  const view = render(<OfficeReadOnlyPreview name="notes.txt" documentId={base.documentId} />);
  await screen.findByText('材料正文');
  expect(screen.queryByRole('button', { name: /下载|转发|相册/ })).toBeNull();
  view.rerender(
    <OfficeReadOnlyPreview allowDelivery name="notes.txt" documentId={base.documentId} />
  );
  expect(screen.getByRole('button', { name: '下载文件' })).toBeTruthy();
  view.rerender(<OfficeReadOnlyPreview name="notes.txt" documentId={base.documentId} />);
  expect(screen.queryByRole('button', { name: /下载|转发|相册/ })).toBeNull();
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

it('opens an attachment once for preview and reports read failures without claiming empty content', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'open') return base;
    throw new Error('读取失败');
  });
  render(<OfficeReadOnlyPreview name="notes.txt" attachmentId="attachment-a" />);
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toBe('读取失败');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(invokeOffice).toHaveBeenCalledTimes(4));
  const opens = vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'open');
  expect(opens[0]![2]).toBe(opens[1]![2]);
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.every(([operation]) => ['inspect', 'open'].includes(operation))
  ).toBe(true);
});

it('aborts an outstanding read while hidden and reloads the authorized view on return', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.mocked(invokeOffice).mockImplementation(() => new Promise(() => {}));
  render(<OfficeReadOnlyPreview name="notes.docx" documentId={base.documentId} />);
  await waitFor(() => expect(invokeOffice).toHaveBeenCalledOnce());
  const signal = vi.mocked(invokeOffice).mock.calls[0]![3];
  expect(signal?.aborted).toBe(false);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(signal?.aborted).toBe(true);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(invokeOffice).toHaveBeenCalledTimes(2));
  hidden.mockRestore();
});
