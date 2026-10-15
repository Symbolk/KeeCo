import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionDocumentReference } from '@keeco/contracts';
import { invokeOffice, type OfficeDocument } from '../api/office';
import { OfficeReferenceSource } from './OfficeReferenceSource';

vi.mock('../api/office', async (original) => ({
  ...(await original<typeof import('../api/office')>()),
  invokeOffice: vi.fn()
}));
const reference: SessionDocumentReference = {
  annotations: [],
  intent: 'analysis',
  selection: {
    documentId: 'doc',
    version: 2,
    digest: 'a'.repeat(64),
    format: 'text',
    name: '记录.txt',
    label: '选中原文',
    startCharacter: 0,
    endCharacter: 3
  }
};
function view(text = '原文字'): OfficeDocument {
  return {
    documentId: 'doc',
    version: 2,
    digest: 'a'.repeat(64),
    format: 'text',
    result: {
      currentVersion: 3,
      referenceKind: 'saved',
      inspect: { text, kind: 'text' },
      referenceCoverage: { offset: 0, complete: true }
    }
  };
}
afterEach(cleanup);
beforeEach(() => {
  vi.mocked(invokeOffice).mockReset();
});

it('shows historical cited bytes as read-only and calls only the trusted source reader', async () => {
  vi.mocked(invokeOffice).mockResolvedValue(view());
  render(<OfficeReferenceSource reference={reference} onClose={vi.fn()} />);
  expect(await screen.findByText('原文字')).toBeTruthy();
  expect(screen.getByText(/当前保存稿已到版本 3/)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(invokeOffice).toHaveBeenCalledExactlyOnceWith('readreference', {
    documentId: 'doc',
    reference,
    offset: 0
  });
});

it('rejects an incorrect digest without falling back to the current document', async () => {
  vi.mocked(invokeOffice).mockResolvedValue({ ...view('当前稿'), digest: 'b'.repeat(64) });
  render(<OfficeReferenceSource reference={reference} onClose={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toContain('引用来源暂时无法读取');
  expect(screen.queryByText('当前稿')).toBeNull();
  expect(invokeOffice).toHaveBeenCalledTimes(1);
});

it('requires snapshot identity, baseline and sequence proof before showing a draft', async () => {
  const draft = {
    ...reference,
    snapshotId: '0199aa00-0000-7000-8000-000000000001',
    savedDigest: 'b'.repeat(64),
    draftSequence: 9
  };
  vi.mocked(invokeOffice).mockResolvedValue(view('错误快照'));
  render(<OfficeReferenceSource reference={draft} onClose={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toContain('引用来源暂时无法读取');
  expect(screen.queryByText('错误快照')).toBeNull();
  vi.mocked(invokeOffice).mockResolvedValue({
    ...view('草稿字'),
    snapshot: true,
    snapshotId: draft.snapshotId,
    savedDigest: draft.savedDigest,
    draftSequence: 9
  });
  fireEvent.click(screen.getByRole('button', { name: '重试读取来源' }));
  expect(await screen.findByText('草稿字')).toBeTruthy();
  expect(screen.getByText(/草稿快照，尚未保存/)).toBeTruthy();
});

it('ignores a late response after the citation changes', async () => {
  let resolveFirst!: (value: OfficeDocument) => void;
  vi.mocked(invokeOffice)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    )
    .mockResolvedValue(view('第二条'));
  const { rerender } = render(<OfficeReferenceSource reference={reference} onClose={vi.fn()} />);
  await waitFor(() => expect(invokeOffice).toHaveBeenCalledTimes(1));
  rerender(
    <OfficeReferenceSource
      reference={{ ...reference, selection: { ...reference.selection, label: '另一个范围' } }}
      onClose={vi.fn()}
    />
  );
  expect(await screen.findByText('第二条')).toBeTruthy();
  await act(async () => resolveFirst(view('过期响应')));
  expect(screen.queryByText('过期响应')).toBeNull();
});

it('explicitly labels partial coverage and navigates only returned source offsets', async () => {
  vi.mocked(invokeOffice)
    .mockResolvedValueOnce({
      ...view('第一部分'),
      result: {
        ...view('第一部分').result,
        referenceCoverage: { offset: 0, complete: false, nextOffset: 16000 }
      }
    })
    .mockResolvedValueOnce({
      ...view('后一部分'),
      result: { ...view('后一部分').result, referenceCoverage: { offset: 16000, complete: true } }
    });
  render(<OfficeReferenceSource reference={reference} onClose={vi.fn()} />);
  expect(await screen.findByText('第一部分')).toBeTruthy();
  expect(screen.getByText(/不能视为完整内容/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下一部分' }));
  expect(await screen.findByText('后一部分')).toBeTruthy();
  expect(invokeOffice).toHaveBeenNthCalledWith(2, 'readreference', {
    documentId: 'doc',
    reference,
    offset: 16000
  });
  expect(screen.getByRole('button', { name: '上一部分' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '下一部分' })).toBeNull();
});
