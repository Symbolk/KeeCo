import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeOffice } from '@keeco/plugins/documents/client/api/office';
import { type OfficeDocument } from '@keeco/shared/api/types/office';
import { useOfficeSheetWindow } from './useOfficeSheetWindow';

vi.mock('@keeco/plugins/documents/client/api/office', () => ({
  invokeOffice: vi.fn(),
  fetchOfficeCapabilities: vi.fn(async () => ({}))
}));
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
const sheet = { sheetId: 's31', name: '末表', rowCount: 3000, cells: [] };
const document: OfficeDocument = {
  documentId: 'd',
  version: 2,
  digest: 'digest-2',
  format: 'xlsx',
  result: { inspect: { partial: true, sheets: [sheet] } }
};
const response = (row: number): OfficeDocument => ({
  ...document,
  result: {
    inspect: {
      partial: true,
      sheets: [
        {
          ...sheet,
          window: { rowStart: row, columnStart: 1, rowCount: 50, columnCount: 20 },
          cells: [{ cell: `A${row}`, value: `第${row}行` }]
        }
      ]
    }
  }
});

it('ignores previous windows and rereads older responses without asking users to reconcile versions', async () => {
  const requests: ((result: OfficeDocument) => void)[] = [];
  vi.mocked(invokeOffice).mockImplementation(
    () => new Promise((resolve) => requests.push(resolve))
  );
  const { result, rerender } = renderHook(
    ({ row, revision }) => useOfficeSheetWindow(revision, sheet, row, 1, 50, 20),
    { initialProps: { row: 1001, revision: document } }
  );
  expect(result.current.sheet).toBeUndefined();
  rerender({ row: 2001, revision: document });
  await act(async () => requests[1](response(2001)));
  expect(result.current.sheet?.cells[0].value).toBe('第2001行');
  await act(async () => requests[0](response(1001)));
  expect(result.current.sheet?.cells[0].value).toBe('第2001行');
  rerender({ row: 2001, revision: { ...document, version: 3, digest: 'digest-3' } });
  expect(result.current.sheet).toBeUndefined();
  await act(async () => requests[2](response(2001)));
  expect(result.current.sheet).toBeUndefined();
  expect(result.current.error).toBeUndefined();
  await act(async () => requests[3]({ ...response(2001), version: 4, digest: 'latest' }));
  expect(result.current.sheet?.cells[0].value).toBe('第2001行');
  expect(result.current.error).toBeUndefined();
  expect(invokeOffice).toHaveBeenLastCalledWith(
    'inspect',
    {
      documentId: 'd',
      target: { sheetId: 's31', rowStart: 2001, columnStart: 1, rowCount: 50, columnCount: 20 }
    },
    undefined,
    expect.any(AbortSignal)
  );
});

it('never treats failed or partial reads as an editable empty sheet and retries read-only', async () => {
  vi.mocked(invokeOffice)
    .mockRejectedValueOnce(new Error('连接中断'))
    .mockResolvedValueOnce(response(1001));
  const { result } = renderHook(() => useOfficeSheetWindow(document, sheet, 1001, 1, 50, 20));
  await waitFor(() => expect(result.current.error).toBe('连接中断'));
  expect(result.current.sheet).toBeUndefined();
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.sheet?.cells[0].value).toBe('第1001行'));
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

it('loads actual cells in a protected sheet while retaining its read-only status', async () => {
  const readOnly = { ...sheet, editable: false, readOnlyCode: 'protected_worksheet' };
  const received = response(1);
  received.result!.inspect!.sheets![0] = {
    ...received.result!.inspect!.sheets![0],
    editable: false,
    readOnlyCode: 'protected_worksheet'
  };
  vi.mocked(invokeOffice).mockResolvedValue(received);
  const { result } = renderHook(() => useOfficeSheetWindow(document, readOnly, 1, 1, 50, 20));
  await waitFor(() => expect(result.current.sheet?.cells[0].value).toBe('第1行'));
  expect(result.current.sheet?.editable).toBe(false);
  expect(result.current.error).toBeUndefined();
});

it('uses the default viewport of a small sheet without another read after a revision update', () => {
  const small = {
    ...sheet,
    rowCount: 14,
    columnCount: 10,
    window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
  };
  const { result, rerender } = renderHook(
    ({ revision }) => useOfficeSheetWindow(revision, small, 1, 1, 50, 20),
    { initialProps: { revision: document } }
  );
  expect(result.current.sheet).toBe(small);
  expect(result.current.loading).toBe(false);
  rerender({ revision: { ...document, version: 3, digest: 'digest-3' } });
  expect(result.current.sheet).toBe(small);
  expect(result.current.loading).toBe(false);
  expect(invokeOffice).not.toHaveBeenCalled();
});
