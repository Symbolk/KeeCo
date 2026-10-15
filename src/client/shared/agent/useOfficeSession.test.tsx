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
import type { ReactNode } from 'react';
import { EditorDraftScope, editorDraftKey } from './editorDraftStorage';
import { pptTextCommands } from './officeTextEdit';
import type { SessionDocumentReference } from '@keeco/contracts';
import type { OfficePreparedBaseline } from './officeRequestPreparation';

const confirmClose = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@keeco/components/basic', async (original) => {
  const actual = await original<typeof import('@keeco/components/basic')>();
  return {
    ...actual,
    App: { ...actual.App, useApp: () => ({ modal: { confirm: confirmClose } }) }
  };
});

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
const sheetVersion = (number: number): OfficeDocument => ({
  documentId: 'doc',
  version: number,
  digest: String(number).repeat(64),
  format: 'xlsx',
  result: {
    inspect: {
      kind: 'xlsx',
      sheets: [
        { sheetId: 'sheet-1', name: '明细', rowCount: 1, cells: [{ cell: 'A1', value: '旧值' }] }
      ]
    }
  }
});
const pptVersion = (number: number, text: string): OfficeDocument => ({
  documentId: 'doc',
  version: number,
  digest: String(number).repeat(64),
  format: 'pptx',
  result: {
    inspect: {
      kind: 'pptx',
      slides: [
        {
          slideId: 'slide-1',
          elements: [
            {
              elementId: 'body',
              kind: 'shape',
              name: '正文',
              capability: 'editableVerified',
              text,
              paragraphs: [{ paragraphId: 'paragraph-1', text }]
            }
          ]
        }
      ]
    }
  }
});
let latest: OfficeDocument;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  confirmClose.mockResolvedValue(true);
  latest = version(4);
  vi.mocked(listOfficeProposals).mockResolvedValue([]);
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'open' ? version(1) : latest
  );
});
afterEach(cleanup);

const directReference = (): SessionDocumentReference => ({
  intent: 'direct',
  annotations: [],
  selection: {
    documentId: 'doc',
    version: 4,
    digest: '4'.repeat(64),
    format: 'docx',
    name: '稿件.docx',
    label: '第一段',
    blockId: 'p1'
  }
});

it('prepares only the frozen draft and retains typing after the preparation starts', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '冻结稿' }],
      '冻结稿'
    )
  );
  const capture = result.current.captureRequest([directReference()]);
  const sequence = capture.draftSequence;
  let finish!: (view: OfficeDocument) => void;
  const save = new Promise<OfficeDocument>((resolve) => {
    finish = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'transact' ? save : latest
  );
  let prepared!: Promise<OfficePreparedBaseline>;
  act(() => {
    prepared = capture.prepare();
  });
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '后续新稿' }],
      '后续新稿'
    )
  );
  latest = version(5);
  await act(async () => {
    finish(latest);
    expect(await prepared).toEqual({ documentId: 'doc', version: 5, digest: '5'.repeat(64) });
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')[0]?.[1]
  ).toMatchObject({
    baseVersion: 4,
    baseDigest: '4'.repeat(64),
    commands: [{ type: 'setTextBody', blockId: 'p1', text: '冻结稿' }]
  });
  expect(result.current.values['block:p1']).toBe('后续新稿');
  expect(result.current.dirty).toBe(true);
  expect(result.current.draftSequence).toBeGreaterThan(sequence);
});

it('rejects a changed draft before preparation starts and makes no write', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  const capture = result.current.captureRequest([directReference()]);
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'later' }],
      'later'
    )
  );
  await expect(capture.prepare()).rejects.toThrow('冻结后文档或草稿已变化');
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('does not carry an old paragraph anchor through an unverified structural draft', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'structure',
      [{ type: 'insertParagraph', text: 'inserted', afterBlockId: 'p1' }],
      'inserted'
    )
  );
  expect(() => result.current.captureRequest([directReference()])).toThrow('草稿含结构变更');
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.some(([operation]) => operation === 'transact' || operation === 'snapshot')
  ).toBe(false);
  expect(result.current.dirty).toBe(true);
});

it('does not prepare a later remote revision as the receipt of its frozen draft', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'frozen' }],
      'frozen'
    )
  );
  const capture = result.current.captureRequest([directReference()]);
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      latest = version(6);
      return version(5);
    }
    return latest;
  });
  await act(async () => {
    await expect(capture.prepare()).rejects.toThrow('回读时出现其他更新');
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')
  ).toHaveLength(1);
  expect(result.current.document?.version).toBe(6);
});

it.each(['analysis', 'preview'] as const)(
  'never implicitly saves a dirty %s reference',
  async (intent) => {
    const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
    await waitFor(() => expect(result.current.document?.version).toBe(4));
    act(() =>
      result.current.stage(
        'block:p1',
        [{ type: 'setTextBody', blockId: 'p1', text: 'draft' }],
        'draft'
      )
    );
    const sequence = result.current.draftSequence;
    vi.mocked(invokeOffice).mockImplementation(async (operation) =>
      operation === 'snapshot'
        ? {
            ...version(4),
            digest: 'a'.repeat(64),
            snapshotId: '01900000-0000-7000-8000-000000000010',
            savedDigest: '4'.repeat(64),
            snapshot: true,
            draftSequence: sequence
          }
        : latest
    );
    const capture = result.current.captureRequest([{ ...directReference(), intent }]);
    expect(await capture.prepare()).toMatchObject({
      version: 4,
      digest: 'a'.repeat(64),
      snapshotId: '01900000-0000-7000-8000-000000000010',
      savedDigest: '4'.repeat(64)
    });
    expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
      false
    );
    expect(result.current.dirty).toBe(true);
    expect(result.current.document?.version).toBe(4);
    expect(result.current.values['block:p1']).toBe('draft');
  }
);

it('keeps later typing outside a frozen read-only draft snapshot', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'frozen' }],
      'frozen'
    )
  );
  const sequence = result.current.draftSequence;
  let finish!: (snapshot: OfficeDocument) => void;
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'snapshot'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : latest
  );
  const capture = result.current.captureRequest([{ ...directReference(), intent: 'analysis' }]);
  const pending = capture.prepare();
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'new input' }],
      'new input'
    )
  );
  finish({
    ...version(4),
    digest: 'a'.repeat(64),
    snapshot: true,
    snapshotId: '01900000-0000-7000-8000-000000000010',
    savedDigest: '4'.repeat(64),
    draftSequence: sequence
  });
  expect(await pending).toMatchObject({ version: 4, digest: 'a'.repeat(64) });
  expect(result.current.values['block:p1']).toBe('new input');
  expect(result.current.dirty).toBe(true);
});

it('reuses the same snapshot request after unknown replies without saving or allocating a second logical request', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'draft' }],
      'draft'
    )
  );
  const sequence = result.current.draftSequence;
  let attempts = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation !== 'snapshot') return latest;
    if (++attempts < 3) throw new ApiError(503, 'unknown');
    return {
      ...version(4),
      digest: 'a'.repeat(64),
      snapshot: true,
      snapshotId: '01900000-0000-7000-8000-000000000010',
      savedDigest: '4'.repeat(64),
      draftSequence: sequence
    };
  });
  await expect(
    result.current.captureRequest([{ ...directReference(), intent: 'analysis' }]).prepare()
  ).rejects.toThrow('unknown');
  await result.current.captureRequest([{ ...directReference(), intent: 'analysis' }]).prepare();
  const requests = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'snapshot');
  expect(requests).toHaveLength(3);
  expect(new Set(requests.map((call) => call[2])).size).toBe(1);
  expect(result.current.document?.version).toBe(4);
});

it('confirms a matching draft snapshot in one commit and rejects an older draft sequence without writing', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'draft' }],
      'draft'
    )
  );
  const sequence = result.current.draftSequence;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'confirm') latest = version(5);
    return latest;
  });
  await act(async () =>
    expect(
      await result.current.run('confirm', {
        proposalId: 'proposal',
        snapshotId: '01900000-0000-7000-8000-000000000010',
        draftSequence: sequence + 1
      })
    ).toBe(false)
  );
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.some(([operation]) => operation === 'confirm' || operation === 'transact')
  ).toBe(false);
  await act(async () =>
    expect(
      await result.current.run('confirm', {
        proposalId: 'proposal',
        snapshotId: '01900000-0000-7000-8000-000000000010',
        draftSequence: sequence
      })
    ).toBe(true)
  );
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'confirm')
  ).toHaveLength(1);
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
  expect(result.current.dirty).toBe(false);
});

it('rejects a proposal without saving, clearing a dirty draft, or erasing its local undo history', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'draft' }],
      'draft'
    )
  );
  await act(async () =>
    expect(await result.current.run('reject', { proposalId: 'proposal' })).toBe(true)
  );
  expect(result.current.values['block:p1']).toBe('draft');
  expect(result.current.dirty).toBe(true);
  await act(async () => expect(await result.current.undo()).toBe(true));
  expect(result.current.dirty).toBe(false);
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.some(([operation]) => operation === 'transact' || operation === 'undo')
  ).toBe(false);
});

it('clears abandoned drafts in a retained session and keeps them when closing is cancelled', async () => {
  latest = sourceVersion(4);
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'page.html' }));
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
          replacement: 'draft'
        }
      ],
      'draft'
    )
  );
  confirmClose.mockResolvedValueOnce(false);
  await act(async () => expect(await result.current.canLeave()).toBe(false));
  expect(result.current.dirty).toBe(true);
  expect(result.current.values['source-window']).toBe('draft');
  await act(async () => expect(await result.current.canLeave()).toBe(true));
  expect(result.current.dirty).toBe(false);
  expect(result.current.values).toEqual({});
  expect(result.current.document?.result?.inspect?.text).toBe('source');
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('keeps typing responsive during a DOCX save and commits the newer text afterward', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '第一稿' }],
      '第一稿'
    )
  );
  let finishFirstSave!: (view: OfficeDocument) => void;
  const firstMutation = new Promise<OfficeDocument>((resolve) => {
    finishFirstSave = resolve;
  });
  let mutationCount = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      if (++mutationCount === 1) return firstMutation;
      latest = version(6);
    }
    return latest;
  });
  let firstSave!: Promise<boolean>;
  act(() => {
    firstSave = result.current.save();
  });
  expect(result.current.busy).toBe('transact');

  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '第一稿，继续写' }],
      '第一稿，继续写'
    )
  );
  expect(result.current.values['block:p1']).toBe('第一稿，继续写');
  latest = version(5);
  await act(async () => {
    finishFirstSave(version(5));
    expect(await firstSave).toBe(true);
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.values['block:p1']).toBe('第一稿，继续写');
  expect(result.current.dirty).toBe(true);

  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  const writes = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact');
  expect(writes).toHaveLength(2);
  expect(writes[1]?.[1]).toEqual(
    expect.objectContaining({
      commands: [{ type: 'setTextBody', blockId: 'p1', text: '第一稿，继续写' }]
    })
  );
  expect(result.current.dirty).toBe(false);
});

it('does not discard a DOCX edit that returns to the old text while saving', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '临时文字' }],
      '临时文字'
    )
  );
  let finishSave!: (view: OfficeDocument) => void;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact')
      return new Promise<OfficeDocument>((resolve) => {
        finishSave = resolve;
      });
    return latest;
  });
  let save!: Promise<boolean>;
  act(() => {
    save = result.current.save();
  });
  act(() => result.current.stage('block:p1', [], '源内容'));
  latest = version(5);
  await act(async () => {
    finishSave(version(5));
    await save;
  });
  expect(result.current.values['block:p1']).toBe('源内容');
  expect(result.current.staged['block:p1']).toEqual([
    { type: 'setTextBody', blockId: 'p1', text: '源内容' }
  ]);
  expect(result.current.dirty).toBe(true);
});

it('preserves later typing on the confirmed version when another writer wins before readback', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'draft.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'first' }],
      'first'
    )
  );
  let finish!: (view: OfficeDocument) => void;
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'transact')
      return new Promise<OfficeDocument>((resolve) => {
        finish = resolve;
      });
    if (operation === 'inspect' && input.targetVersion === 5) return version(5);
    return latest;
  });
  let save!: Promise<boolean>;
  act(() => {
    save = result.current.save();
  });
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'later' }],
      'later'
    )
  );
  latest = version(6);
  await act(async () => {
    finish(version(5));
    expect(await save).toBe(false);
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.values['block:p1']).toBe('later');
  expect(result.current.conflict).toBe(true);
  expect(result.current.dirty).toBe(true);
  await act(async () => {
    expect(await result.current.save()).toBe(false);
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')
  ).toHaveLength(1);
});

it('retains text typed during an uncertain save when retrying the same receipt', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '第一稿' }],
      '第一稿'
    )
  );
  let failFirstSave!: (reason: Error) => void;
  const firstAttempt = new Promise<OfficeDocument>((_resolve, reject) => {
    failFirstSave = reject;
  });
  let attempts = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'getoperation') throw new ApiError(404, 'receipt unavailable');
    if (operation === 'transact') {
      if (++attempts === 1) return firstAttempt;
      latest = version(5);
    }
    return latest;
  });
  let firstSave!: Promise<boolean>;
  act(() => {
    firstSave = result.current.save();
  });
  act(() =>
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '第一稿，后来又写' }],
      '第一稿，后来又写'
    )
  );
  await act(async () => {
    failFirstSave(new TypeError('response lost'));
    expect(await firstSave).toBe(false);
  });
  expect(result.current.uncertain).toBe(true);
  await act(async () => {
    expect(await result.current.retryPending()).toBe(true);
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.values['block:p1']).toBe('第一稿，后来又写');
  expect(result.current.dirty).toBe(true);
});

it('keeps spreadsheet cell changes queued while the previous revision saves', async () => {
  latest = sheetVersion(4);
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '明细.xlsx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage(
      'cell:sheet-1:A1',
      [{ type: 'setTableCell', sheetId: 'sheet-1', cell: 'A1', value: '第一笔' }],
      '第一笔'
    )
  );
  let finishFirstSave!: (view: OfficeDocument) => void;
  const firstMutation = new Promise<OfficeDocument>((resolve) => {
    finishFirstSave = resolve;
  });
  let writes = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      if (++writes === 1) return firstMutation;
      latest = sheetVersion(6);
    }
    return latest;
  });
  let firstSave!: Promise<boolean>;
  act(() => {
    firstSave = result.current.save();
  });
  act(() =>
    result.current.stage(
      'cell:sheet-1:A1',
      [{ type: 'setTableCell', sheetId: 'sheet-1', cell: 'A1', value: '第二笔' }],
      '第二笔'
    )
  );
  latest = sheetVersion(5);
  await act(async () => {
    finishFirstSave(sheetVersion(5));
    await firstSave;
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.values['cell:sheet-1:A1']).toBe('第二笔');
  expect(result.current.dirty).toBe(true);
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')[1]?.[1]
  ).toEqual(
    expect.objectContaining({
      commands: [{ type: 'setTableCell', sheetId: 'sheet-1', cell: 'A1', value: '第二笔' }]
    })
  );
});

it('rebases source text typed during save before allowing another patch', async () => {
  latest = sourceVersion(4);
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.md' }));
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
          replacement: 'first'
        }
      ],
      'first'
    )
  );
  let finishFirstSave!: (view: OfficeDocument) => void;
  const firstMutation = new Promise<OfficeDocument>((resolve) => {
    finishFirstSave = resolve;
  });
  let writes = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      if (++writes === 1) return firstMutation;
      latest = sourceVersion(6);
    }
    return latest;
  });
  let firstSave!: Promise<boolean>;
  act(() => {
    firstSave = result.current.save();
  });
  act(() =>
    result.current.stage(
      'source-window',
      [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 6,
          expectedText: 'source',
          replacement: 'later'
        }
      ],
      'later'
    )
  );
  latest = {
    ...sourceVersion(5),
    result: {
      inspect: {
        ...sourceVersion(5).result!.inspect!,
        text: 'first',
        nextCharacter: 5,
        characterCount: 5
      }
    }
  };
  await act(async () => {
    finishFirstSave(sourceVersion(5));
    await firstSave;
  });
  expect(result.current.sourceRebasePending).toBe(true);
  expect(result.current.dirty).toBe(true);
  await act(async () => {
    expect(await result.current.save()).toBe(false);
  });
  expect(writes).toBe(1);
  act(() => {
    expect(
      result.current.rebaseSource(
        5,
        '5'.repeat(64),
        [
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 5,
            expectedText: 'first',
            replacement: 'later'
          }
        ],
        'later'
      )
    ).toBe(true);
  });
  expect(result.current.sourceRebasePending).toBe(false);
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')[1]?.[1]
  ).toEqual(
    expect.objectContaining({
      baseVersion: 5,
      baseDigest: '5'.repeat(64),
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 5,
          expectedText: 'first',
          replacement: 'later'
        }
      ]
    })
  );
});

it('refreshes a collaborated document immediately even when proposal listing fails', async () => {
  vi.mocked(listOfficeProposals).mockRejectedValue(new Error('proposal service unavailable'));
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  latest = version(5);

  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('office-document-updated', {
        detail: { documentId: 'doc', version: 5 }
      })
    );
  });

  await waitFor(() => expect(result.current.document?.version).toBe(5));
  expect(result.current.dirty).toBe(false);
  expect(result.current.error).toBe('');
});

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
  expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => op === 'transact')).toBe(false);
  expect(result.current.document?.version).toBe(4);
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

it('reads a lost export receipt for the original inspected version without dispatching another export', async () => {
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
    if (operation === 'getoperation')
      return { ...version(4), attachmentId: 'export-v4', name: '稿件.docx' };
    return latest;
  });
  await act(async () => {
    expect(await result.current.run('export')).toBe(true);
  });
  const exports = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'export');
  expect(exports).toHaveLength(1);
  expect(exports[0]).toEqual([
    'export',
    { documentId: 'doc', targetVersion: 4 },
    expect.any(String)
  ]);
  expect(invokeOffice).toHaveBeenCalledWith('getoperation', {
    documentId: 'doc',
    requestKey: exports[0]?.[2]
  });
  expect(downloadOfficeAttachment).toHaveBeenCalledExactlyOnceWith('export-v4', '稿件.docx');
});

it('exposes the PDF degradation report from the export receipt until cleared', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export')
      return {
        ...latest,
        attachmentId: 'export-v4',
        name: '稿件.pdf',
        pdf: { pageCount: 2, substitutedFonts: ['缺字体'], availableFonts: ['黑体'] }
      };
    return latest;
  });
  await act(async () => {
    await result.current.run('export');
  });
  expect(result.current.exportNotice?.name).toBe('稿件.pdf');
  expect(result.current.exportNotice?.pdf?.pageCount).toBe(2);
  expect(result.current.exportNotice?.pdf?.substitutedFonts).toEqual(['缺字体']);
  expect(result.current.exportNotice?.pdf?.availableFonts).toEqual(['黑体']);
  act(() => result.current.clearExportNotice());
  expect(result.current.exportNotice).toBeNull();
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

it('resolves a lost response through a read-only lookup of the original receipt', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '保留' }], '保留')
  );
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      latest = version(5);
      throw new TypeError('response lost');
    }
    return latest;
  });
  await act(async () => {
    await result.current.save();
  });
  expect(result.current.uncertain).toBe(false);
  const first = vi.mocked(invokeOffice).mock.calls.find(([operation]) => operation === 'transact');

  const writes = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact');
  expect(writes).toHaveLength(1);
  expect(invokeOffice).toHaveBeenCalledWith('getoperation', {
    documentId: 'doc',
    requestKey: first?.[2]
  });
  expect(result.current.document?.version).toBe(5);
  expect(result.current.uncertain).toBe(false);
});

it('keeps the original baseline and requires review of concurrent agent changes', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  act(() =>
    result.current.stage('p1', [{ type: 'setTextBody', blockId: 'p1', text: '未保存' }], '未保存')
  );
  latest = version(5);
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.conflict).toBe(true);
  expect(result.current.document?.version).toBe(4);
  expect(result.current.values.p1).toBe('未保存');
  await act(async () => {
    await result.current.save();
  });
  expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => op === 'transact')).toBe(false);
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

it('re-inspects a PPT after a save receipt with partial metadata', async () => {
  const complete = {
    ...version(5),
    format: 'pptx' as const,
    result: {
      inspect: {
        slides: [{ slideId: 'slide-1', elements: [] }]
      }
    }
  };
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '演示.pptx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  let saved = false;
  let inspectedAfterSave = false;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      saved = true;
      return {
        ...complete,
        result: { inspect: { appliedCommands: 1 } }
      } as OfficeDocument;
    }
    if (operation === 'inspect' && saved) inspectedAfterSave = true;
    return complete;
  });

  await act(async () => {
    await result.current.apply('text:body', [
      { type: 'setTextBody', elementId: 'body', text: '新正文' }
    ]);
  });

  expect(result.current.document?.version).toBe(5);
  expect(result.current.document?.result?.inspect?.slides).toHaveLength(1);
  expect(inspectedAfterSave).toBe(true);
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

it('rebases queued PPT text onto the inspected revision, including a revert to original text', async () => {
  latest = pptVersion(4, '原文');
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '演示.pptx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  let finishFirst!: (saved: OfficeDocument) => void;
  let finishSecond!: (saved: OfficeDocument) => void;
  const firstMutation = new Promise<OfficeDocument>((resolve) => {
    finishFirst = resolve;
  });
  const secondMutation = new Promise<OfficeDocument>((resolve) => {
    finishSecond = resolve;
  });
  let mutations = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') return ++mutations === 1 ? firstMutation : secondMutation;
    return latest;
  });
  const original = pptVersion(4, '原文').result!.inspect!.slides![0]!.elements[0]!;
  let first!: Promise<boolean> | undefined;
  act(() => {
    first = result.current.apply('text:body', pptTextCommands(original, '第一次'), '第一次');
  });
  act(() => {
    result.current.apply('text:body', pptTextCommands(original, '原文'), '原文');
  });
  expect(result.current.values['text:body']).toBe('原文');
  latest = pptVersion(5, '第一次');
  await act(async () => {
    finishFirst(pptVersion(5, '第一次'));
    await first;
  });
  await waitFor(() => expect(mutations).toBe(2));
  const writes = vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact');
  expect(writes[1]?.[1]).toEqual(
    expect.objectContaining({
      commands: pptTextCommands(
        pptVersion(5, '第一次').result!.inspect!.slides![0]!.elements[0]!,
        '原文'
      )
    })
  );
  expect(result.current.values['text:body']).toBe('原文');
  latest = pptVersion(6, '原文');
  await act(async () => {
    finishSecond(pptVersion(6, '原文'));
  });
  await waitFor(() => expect(result.current.document?.version).toBe(6));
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

it('undoes local drafts, then reverses persisted operation IDs and redoes their inverse', async () => {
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
  const savedId = '019f0000-0000-7000-8000-000000000001',
    inverseId = '019f0000-0000-7000-8000-000000000002',
    redoId = '019f0000-0000-7000-8000-000000000003';
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact' || operation === 'undo') {
      const prior = latest;
      latest = version(latest.version + 1);
      const depth = latest.version === 6 ? 1 : latest.version === 7 ? 2 : 0;
      latest = {
        ...latest,
        operationId: depth === 1 ? inverseId : depth === 2 ? redoId : savedId,
        operation: {
          id: depth === 1 ? inverseId : depth === 2 ? redoId : savedId,
          documentId: 'doc',
          kind: depth ? 'revert_operation' : 'transact',
          source: 'human',
          baseVersion: prior.version,
          baseDigest: prior.digest,
          resultVersion: latest.version,
          resultDigest: latest.digest,
          createdAt: '2026-10-14T00:00:00.000Z',
          ...(depth ? { reversionDepth: depth } : {})
        }
      };
    }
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
    expect.objectContaining({ operationId: savedId, baseVersion: 5 }),
    expect.any(String)
  );
  await act(async () => {
    await result.current.redo();
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'undo',
    expect.objectContaining({ operationId: inverseId, baseVersion: 6 }),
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

const recoveryWrapper = ({ children }: { children: ReactNode }) => (
  <EditorDraftScope.Provider value="account:session-a">{children}</EditorDraftScope.Provider>
);

it.each(['docx', 'xlsx', 'pptx', 'markdown'] as const)(
  'restores %s drafts after unmount and clears only confirmed saves',
  async (format) => {
    latest = { ...version(4), format };
    const source = { documentId: 'doc', name: `draft.${format}` };
    const first = renderHook(() => useOfficeSession(source), { wrapper: recoveryWrapper });
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    act(() =>
      first.result.current.stage(
        'p1',
        [{ type: 'setTextBody', blockId: 'p1', text: 'recovery' }],
        'recovery'
      )
    );
    await act(async () => expect(await first.result.current.canLeave()).toBe(true));
    expect(confirmClose).not.toHaveBeenCalled();
    first.unmount();
    const second = renderHook(() => useOfficeSession(source), { wrapper: recoveryWrapper });
    await waitFor(() => expect(second.result.current.recovered).toBe(true));
    expect(second.result.current.values.p1).toBe('recovery');
    expect(second.result.current.dirty).toBe(true);
    latest = { ...version(5), format };
    await act(async () => expect(await second.result.current.save()).toBe(true));
    expect(localStorage.getItem(editorDraftKey('account:session-a', 'office:doc'))).toBeNull();
  }
);

it('restores the original baseline on a version conflict without replaying a write', async () => {
  const first = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'a.docx' }), {
    wrapper: recoveryWrapper
  });
  await waitFor(() => expect(first.result.current.loading).toBe(false));
  act(() =>
    first.result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'local' }],
      'local'
    )
  );
  first.unmount();
  latest = version(5);
  const next = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'a.docx' }), {
    wrapper: recoveryWrapper
  });
  await waitFor(() => expect(next.result.current.conflict).toBe(true));
  expect(next.result.current.document?.version).toBe(4);
  expect(next.result.current.values.p1).toBe('local');
  await act(async () => expect(await next.result.current.save()).toBe(false));
  expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => op === 'transact')).toBe(false);
});

it('preserves failed-save receipt identity across refresh and retries exactly that operation', async () => {
  const first = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'a.docx' }), {
    wrapper: recoveryWrapper
  });
  await waitFor(() => expect(first.result.current.loading).toBe(false));
  act(() =>
    first.result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'pending' }],
      'pending'
    )
  );
  vi.mocked(invokeOffice).mockImplementation(async (op) => {
    if (op === 'transact') throw new ApiError(503, 'offline');
    if (op === 'getoperation') throw new ApiError(404, 'receipt unavailable');
    return latest;
  });
  await act(async () => expect(await first.result.current.save()).toBe(false));
  const original = vi.mocked(invokeOffice).mock.calls.find(([op]) => op === 'transact');
  first.unmount();
  const next = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'a.docx' }), {
    wrapper: recoveryWrapper
  });
  await waitFor(() => expect(next.result.current.uncertain).toBe(true));
  expect(next.result.current.values.p1).toBe('pending');
  vi.mocked(invokeOffice).mockImplementation(async () => latest);
  await act(async () => expect(await next.result.current.retryPending()).toBe(true));
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.filter(([op]) => op === 'transact')
      .at(-1)
  ).toEqual(original);
  expect(localStorage.getItem(editorDraftKey('account:session-a', 'office:doc'))).toBeNull();
});

it('warns on unavailable recovery storage and still asks before losing the in-memory draft', async () => {
  const hook = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'a.docx' }), {
    wrapper: recoveryWrapper
  });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  try {
    act(() =>
      hook.result.current.stage(
        'p1',
        [{ type: 'setTextBody', blockId: 'p1', text: 'keep' }],
        'keep'
      )
    );
    expect(hook.result.current.error).toContain('浏览器存储');
    confirmClose.mockResolvedValue(false);
    await act(async () => expect(await hook.result.current.canLeave()).toBe(false));
    expect(hook.result.current.values.p1).toBe('keep');
  } finally {
    storage.mockRestore();
  }
});

it('undoes and redoes a recovered draft locally without reverting a server revision', async () => {
  const source = { documentId: 'doc', name: 'a.docx' };
  const first = renderHook(() => useOfficeSession(source), { wrapper: recoveryWrapper });
  await waitFor(() => expect(first.result.current.loading).toBe(false));
  act(() =>
    first.result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'recover' }],
      'recover'
    )
  );
  first.unmount();
  const next = renderHook(() => useOfficeSession(source), { wrapper: recoveryWrapper });
  await waitFor(() => expect(next.result.current.recovered).toBe(true));
  await act(async () => expect(await next.result.current.undo()).toBe(true));
  expect(next.result.current.dirty).toBe(false);
  await act(async () => expect(await next.result.current.redo()).toBe(true));
  expect(next.result.current.values.p1).toBe('recover');
  expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => ['undo', 'transact'].includes(op))).toBe(
    false
  );
});

it('discards an operation-list response after the authoritative saved version advances', async () => {
  const hook = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'history.docx' }));
  await waitFor(() => expect(hook.result.current.document?.version).toBe(4));
  let finish!: (value: OfficeDocument) => void;
  const pending = new Promise<OfficeDocument>((resolve) => {
    finish = resolve;
  });
  let pendingRead = true;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'listoperations' && pendingRead) {
      pendingRead = false;
      return pending;
    }
    return latest;
  });
  let read!: Promise<boolean>;
  act(() => {
    read = hook.result.current.refreshOperations();
  });
  latest = version(5);
  await act(async () => {
    await hook.result.current.refresh();
  });
  await act(async () => {
    finish({
      ...version(4),
      result: {
        operations: [
          {
            id: '019f0000-0000-7000-8000-000000000014',
            documentId: 'doc',
            kind: 'transact',
            source: 'human',
            baseVersion: 3,
            baseDigest: version(3).digest,
            resultVersion: 4,
            resultDigest: version(4).digest,
            createdAt: '2026-10-14T00:00:00.000Z'
          }
        ]
      }
    });
    expect(await read).toBe(false);
  });
  expect(hook.result.current.document?.version).toBe(5);
  expect(hook.result.current.operations).toEqual([]);
});

it('reports operation-read failures without saving or discarding a dirty draft', async () => {
  const hook = renderHook(() => useOfficeSession({ documentId: 'doc', name: 'history.docx' }));
  await waitFor(() => expect(hook.result.current.document?.version).toBe(4));
  act(() =>
    hook.result.current.stage(
      'p1',
      [{ type: 'setTextBody', blockId: 'p1', text: 'retained draft' }],
      'retained draft'
    )
  );
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'listoperations') throw new ApiError(503, 'unavailable');
    return latest;
  });
  await act(async () => expect(await hook.result.current.refreshOperations()).toBe(false));
  expect(hook.result.current.operationsError).toContain('请重试');
  expect(hook.result.current.values.p1).toBe('retained draft');
  expect(hook.result.current.dirty).toBe(true);
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('sends text drafts before run formats and cancels ranges that outgrew the final text', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  // Baseline p1 is 源内容 (3 characters). One run still fits the final draft
  // text, one does not: the outgrown range is cancelled with a notice instead
  // of letting the backend reject the whole transaction.
  act(() => {
    result.current.stage('run:p1:0:5', [
      { type: 'setRunStyle', blockId: 'p1', start: 0, count: 5, bold: true }
    ]);
    result.current.stage('run:p1:0:2', [
      { type: 'setRunStyle', blockId: 'p1', start: 0, count: 2, italic: true }
    ]);
    result.current.stage(
      'block:p1',
      [{ type: 'setTextBody', blockId: 'p1', text: '新稿' }],
      '新稿'
    );
  });
  await act(async () => {
    await result.current.run('transact');
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')[0]?.[1]
  ).toMatchObject({
    commands: [
      { type: 'setTextBody', blockId: 'p1', text: '新稿' },
      { type: 'setRunStyle', blockId: 'p1', start: 0, count: 2, italic: true }
    ]
  });
  expect(result.current.error).toContain('部分选区格式已取消');
});

it('undoes a saved run-format revision through the operation ledger', async () => {
  const { result } = renderHook(() => useOfficeSession({ documentId: 'doc', name: '稿件.docx' }));
  await waitFor(() => expect(result.current.document?.version).toBe(4));
  const savedId = '019f0000-0000-7000-8000-000000000021';
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'listoperations')
      return {
        documentId: 'doc',
        version: latest.version,
        digest: latest.digest,
        result: {
          operations: [
            {
              id: savedId,
              documentId: 'doc',
              kind: 'transact',
              source: 'human',
              baseVersion: 4,
              baseDigest: '4'.repeat(64),
              resultVersion: 5,
              resultDigest: '5'.repeat(64),
              createdAt: '2026-10-14T00:00:00.000Z'
            }
          ]
        }
      } as OfficeDocument;
    if (operation === 'transact' || operation === 'undo') {
      const prior = latest;
      latest = version(latest.version + 1);
      latest = {
        ...latest,
        operationId: savedId,
        operation: {
          id: savedId,
          documentId: 'doc',
          kind: operation === 'undo' ? 'revert_operation' : 'transact',
          source: 'human',
          baseVersion: prior.version,
          baseDigest: prior.digest,
          resultVersion: latest.version,
          resultDigest: latest.digest,
          createdAt: '2026-10-14T00:00:00.000Z',
          ...(operation === 'undo' ? { reversionDepth: 1 } : {})
        }
      };
    }
    return latest;
  });
  act(() =>
    result.current.stage('run:p1:0:2', [
      { type: 'setRunStyle', blockId: 'p1', start: 0, count: 2, bold: true }
    ])
  );
  await act(async () => {
    await result.current.save();
  });
  expect(result.current.dirty).toBe(false);
  await act(async () => {
    expect(await result.current.undo()).toBe(true);
  });
  expect(invokeOffice).toHaveBeenCalledWith(
    'undo',
    expect.objectContaining({ operationId: savedId, baseVersion: 5 }),
    expect.any(String)
  );
});
