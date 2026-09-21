import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../api/errors';
import {
  downloadOfficeAttachment,
  invokeOffice,
  listOfficeProposals,
  type OfficeDocument
} from '../api/office';
import { useOfficeSession } from './useOfficeSession';

vi.mock('../api/office', () => ({
  invokeOffice: vi.fn(),
  isSourceDocumentFormat: (format?: string) => ['markdown', 'text', 'code'].includes(format ?? ''),
  fetchOfficeCapabilities: vi.fn(async () => ({})),
  listOfficeProposals: vi.fn(),
  downloadOfficeAttachment: vi.fn()
}));
const version = (number: number): OfficeDocument => ({
  documentId: 'doc',
  version: number,
  digest: String(number).repeat(64),
  format: 'docx',
  result: {
    inspect: { kind: 'docx', blocks: [{ blockId: 'p1', type: 'paragraph', text: '源内容' }] }
  }
});
const sourceVersion = (number: number): OfficeDocument => ({
  documentId: 'doc',
  version: number,
  digest: String(number).repeat(64),
  format: 'markdown',
  name: 'draft.md',
  result: {
    inspect: {
      kind: 'markdown',
      text: 'source',
      startCharacter: 0,
      nextCharacter: 6,
      characterCount: 6,
      lineCount: 1
    }
  }
});
let latest: OfficeDocument;
beforeEach(() => {
  vi.clearAllMocks();
  latest = version(4);
  vi.mocked(listOfficeProposals).mockResolvedValue([]);
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'open' ? version(1) : latest
  );
});
afterEach(cleanup);

it('pins a staged source patch to its original version after a concurrent refresh', async () => {
  latest = sourceVersion(4);
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'draft.md' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'source-window',
      [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 6,
          expectedText: 'source',
          replacement: 'revised'
        }
      ],
      'revised'
    )
  );
  latest = sourceVersion(5);
  await act(async () => {
    await result.current.refresh();
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') throw new ApiError(409, 'conflict');
    return latest;
  });
  await act(async () => {
    await result.current.save();
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'transact',
    expect.objectContaining({ documentId: 'doc', baseVersion: 4, baseDigest: '4'.repeat(64) }),
    expect.any(String)
  );
  expect(result.current.conflict).toBe(true);
  expect(result.current.values['source-window']).toBe('revised');
});

it('saves dirty content before exporting the current document', async () => {
  const { result } = renderHook(() =>
    useOfficeSession({ attachmentId: 'original', name: '原件.docx' })
  );
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '人工内容' }],
      '人工内容'
    )
  );
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') latest = version(5);
    if (operation === 'export') return { ...latest, attachmentId: 'export-v5', name: '修订.docx' };
    return latest;
  });
  await act(async () => {
    await result.current.run('export');
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'transact',
    expect.objectContaining({
      documentId: 'doc',
      commands: [{ type: 'setTextBody', blockId: 'p1', text: '人工内容' }]
    }),
    expect.any(String)
  );
  expect(result.current.dirty).toBe(false);
  const operations = vi.mocked(invokeOffice).mock.calls.map(([operation]) => operation);
  expect(operations.indexOf('transact')).toBeLessThan(operations.indexOf('export'));
  expect(invokeOffice).toHaveBeenCalledWith(
    'export',
    { documentId: 'doc', targetVersion: 5 },
    expect.any(String)
  );
  expect(downloadOfficeAttachment).toHaveBeenCalledWith('export-v5', '修订.docx');
});

it('retries a lost export response with the same inspected version and operation identity', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  let exportAttempts = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export') {
      if (++exportAttempts === 1) {
        latest = version(5);
        throw new TypeError('export response lost');
      }
      return { ...version(4), attachmentId: 'export-v4', name: '稿件.docx' };
    }
    return latest;
  });
  await act(async () => {
    expect(await result.current.run('export')).toBe(true);
  });
  const exports = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'export');
  expect(exports).toHaveLength(2);
  expect(exports[0]).toEqual([
    'export',
    { documentId: 'doc', targetVersion: 4 },
    expect.any(String)
  ]);
  expect(exports[1]).toEqual(exports[0]);
  expect(downloadOfficeAttachment).toHaveBeenCalledExactlyOnceWith('export-v4', '稿件.docx');
});

it('keeps the draft and does not export when its preceding save fails', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '未保存' }], '未保存')
  );
  vi.mocked(invokeOffice).mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await act(async () => {
    expect(await result.current.run('export')).toBe(false);
  });
  expect(result.current.values.p1).toBe('未保存');
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'export')).toBe(
    false
  );
  expect(downloadOfficeAttachment).not.toHaveBeenCalled();
});

it('automatically resolves a lost response using the same operation identity', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '保留' }], '保留')
  );
  vi.mocked(invokeOffice).mockRejectedValueOnce(new TypeError('response lost'));
  await act(async () => {
    await result.current.save();
  });
  expect(result.current.uncertain).toBe(false);
  const first = vi.mocked(invokeOffice).mock.calls.find(([operation]) => operation === 'transact');

  const writes = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact');
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(first);
  expect(result.current.uncertain).toBe(false);
});

it('retains object drafts while loading current agent changes', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '未保存' }], '未保存')
  );
  latest = version(5);
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.conflict).toBe(false);
  expect(result.current.document?.version).toBe(5);
  expect(result.current.values.p1).toBe('未保存');
  await act(async () => {
    await result.current.save();
  });
  expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => op === 'transact')).toBe(true);
});

it('rejects a stale write without discarding drafts or retrying on a newer baseline', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '未保存' }], '未保存')
  );
  vi.mocked(invokeOffice).mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await act(async () => {
    await result.current.save();
  });
  expect(result.current.conflict).toBe(true);
  expect(result.current.values.p1).toBe('未保存');
  expect(result.current.uncertain).toBe(false);
});

it('recovers an acknowledged save with reads only when the subsequent inspect fails', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '已经保存' }],
      '已经保存'
    )
  );
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') return { ...version(5), result: {} };
    throw new TypeError('inspect response lost');
  });
  await act(async () => {
    await result.current.save();
  });
  expect(result.current.awaitingRefresh).toBe(true);
  expect(result.current.uncertain).toBe(false);
  expect(result.current.dirty).toBe(false);
  expect(result.current.values.p1).toBe('已经保存');
  act(() =>
    result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '不能写旧版本' }],
      '不能写旧版本'
    )
  );
  await act(async () => {
    await result.current.save();
    await result.current.retryPending();
  });
  expect(vi.mocked(invokeOffice).mock.calls.filter(([op]) => op === 'transact')).toHaveLength(1);
  vi.mocked(invokeOffice).mockResolvedValue(version(5));
  await act(async () => {
    await result.current.discard();
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.awaitingRefresh).toBe(false);
  expect(result.current.values).toEqual({});
});

it('applies edits in real time against the current baseline without a save step', async () => {
  const { result } = renderHook(() =>
    useOfficeSession({ attachmentId: 'original', name: '原件.pptx' })
  );
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') latest = version(5);
    return latest;
  });
  let committed: boolean | undefined = false;
  await act(async () => {
    committed = await result.current.apply('style:e1', [
      { type: 'setElementStyle', elementId: 'e1', bold: true }
    ]);
  });
  expect(committed).toBe(true);
  const transacts = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact');
  expect(transacts).toHaveLength(1);
  expect(transacts[0]?.[1]).toMatchObject({
    documentId: 'doc',
    commands: [{ type: 'setElementStyle', elementId: 'e1', bold: true }]
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.dirty).toBe(false);
});

it('queues the newest gesture while a commit is in flight and never sends the stale one', async () => {
  const { result } = renderHook(() =>
    useOfficeSession({ attachmentId: 'original', name: '原件.pptx' })
  );
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      if (gate) await gate;
      return latest;
    }
    return latest;
  });
  let first: Promise<boolean> | undefined;
  act(() => {
    first = result.current.apply('style:e1', [
      { type: 'setElementStyle', elementId: 'e1', bold: true }
    ]);
  });
  let queued: Promise<boolean> | undefined;
  act(() => {
    queued = result.current.apply('style:e1', [
      { type: 'setElementStyle', elementId: 'e1', bold: true, italic: true }
    ]);
  });
  expect(queued).toBeUndefined();
  await act(async () => {
    releaseFirst();
    await first;
  });
  await waitFor(() => expect(result.current.busy).toBe(''));
  const commands = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact')
    .map(([, input]) => (input as { commands: unknown }).commands);
  expect(commands).toHaveLength(2);
  expect(commands.at(-1)).toEqual([
    { type: 'setElementStyle', elementId: 'e1', bold: true, italic: true }
  ]);
});

it('preserves a rejected real-time edit for resolving an actual content conflict', async () => {
  const { result } = renderHook(() =>
    useOfficeSession({ attachmentId: 'original', name: '原件.pptx' })
  );
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') throw new ApiError(409, 'conflict');
    return version(7);
  });
  await act(async () => {
    result.current.apply('style:e1', [{ type: 'setElementStyle', elementId: 'e1', bold: true }]);
  });
  await waitFor(() => expect(result.current.conflict).toBe(true));
  expect(result.current.dirty).toBe(true);
  expect(result.current.staged['style:e1']).toEqual([
    { type: 'setElementStyle', elementId: 'e1', bold: true }
  ]);
});

it('opens a document when crypto.randomUUID is unavailable', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    configurable: true,
    value: undefined
  });
  try {
    const { result } = renderHook(() =>
      useOfficeSession({ attachmentId: 'original', name: '原件.docx' })
    );
    await waitFor(() => expect(result.current.document?.version).toBe(4));
    expect(invokeOffice).toHaveBeenCalledWith(
      'open',
      { attachmentId: 'original' },
      expect.any(String)
    );
  } finally {
    if (original) Object.defineProperty(globalThis.crypto, 'randomUUID', original);
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
  }
});

it('undoes and redoes local drafts, then restores exact saved versions', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '修订' }], '修订')
  );
  await act(async () => {
    await result.current.undo();
  });
  expect(result.current.dirty).toBe(false);
  await act(async () => {
    await result.current.redo();
  });
  expect(result.current.values.p1).toBe('修订');
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact' || operation === 'undo') latest = version(latest.version + 1);
    return latest;
  });
  await act(async () => {
    await result.current.save();
  });
  await act(async () => {
    await result.current.undo();
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'undo',
    expect.objectContaining({ targetVersion: 4 }),
    expect.any(String)
  );
  await act(async () => {
    await result.current.redo();
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'undo',
    expect.objectContaining({ targetVersion: 5 }),
    expect.any(String)
  );
});

it('saves range pastes and structural edits in their actual order', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '数据.xlsx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'paste',
      [{ type: 'setRangeValues', sheetId: 's1', range: 'A1:B1', values: [[1, 2]] }],
      { 'cell:s1:A1': '1', 'cell:s1:B1': '2' }
    )
  );
  act(() =>
    result.current.stage(
      'cell',
      [{ type: 'setTableCell', sheetId: 's1', cell: 'A1', number: 3 }],
      '3'
    )
  );
  await act(async () => {
    await result.current.run('transact', {
      commands: [{ type: 'freezePanes', sheetId: 's1', frozenRows: 1, frozenColumns: 0 }]
    });
  });
  const write = vi.mocked(invokeOffice).mock.calls.find(([op]) => op === 'transact');
  expect((write?.[1].commands as Array<{ type: string }>).map((command) => command.type)).toEqual([
    'setRangeValues',
    'setTableCell',
    'freezePanes'
  ]);
  expect(result.current.dirty).toBe(false);
});
