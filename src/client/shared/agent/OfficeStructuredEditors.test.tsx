import { selectOption, selectedOption } from '../test/selectOption';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  downloadOfficeAttachment,
  fetchOfficeCapabilities,
  invokeOffice,
  listOfficeProposals,
  resolveOfficeDocumentFormat,
  type OfficeDocument,
  type OfficeModificationAnnotation,
  type OfficeSelection
} from '../api/office';
import { uploadAgentAttachment } from '../api/agentAttachments';
import { OfficeDocumentEditor } from './OfficeDocumentEditor';
import { wordFontFamily } from '@keeco/components/advanced/OfficeWordText';

vi.mock('../api/office', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/office')>();
  return {
    ...actual,
    invokeOffice: vi.fn(),
    fetchOfficeCapabilities: vi.fn(async () => ({})),
    listOfficeProposals: vi.fn(),
    downloadOfficeAttachment: vi.fn()
  };
});
vi.mock('../api/agentAttachments', () => ({
  downloadAgentAttachment: vi.fn(),
  uploadAgentAttachment: vi.fn()
}));
let view: OfficeDocument;
beforeEach(() => {
  vi.clearAllMocks();
  view = {
    documentId: 'word',
    version: 1,
    digest: 'word-1',
    format: 'docx',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '正文', editable: true }]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') view = { ...view, version: 2, digest: 'word-2' };
    return view;
  });
  vi.mocked(listOfficeProposals).mockResolvedValue([]);
});
afterEach(cleanup);

/** W-01: Word opens in reading mode; tests that edit text enter edit mode first. */
async function enterWordEditing() {
  fireEvent.click(await screen.findByRole('button', { name: '进入编辑' }));
}

it('uses installed East Asian font fallbacks while retaining a Latin font for DOCX text', () => {
  expect(wordFontFamily({ fontEa: '宋体' })).toContain('"Songti SC"');
  expect(wordFontFamily({ fontEa: '宋体' })).toMatch(/^"Calibri", "Arial"/);
  expect(wordFontFamily({ fontLatin: 'Georgia', fontEa: '黑体' })).toContain('"Heiti SC"');
});

it('keeps document controls in the title row as labeled icons', async () => {
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  const header = rendered.container.querySelector<HTMLElement>('.office-preview-head')!;
  const toolbar = header.querySelector<HTMLElement>('.office-suite-toolbar')!;
  expect(toolbar).toBeTruthy();
  expect(
    rendered.container.querySelector('.office-document-editor > .office-suite-toolbar')
  ).toBeNull();
  expect(
    within(toolbar).getByRole('checkbox', { name: '自动保存' }).getAttribute('title')
  ).toContain('已保存');
  expect(within(toolbar).getByRole('combobox', { name: '文档缩放' })).toBeTruthy();
  const versions = within(header).getByRole('button', { name: '查看文档版本' });
  expect(versions.textContent).toBe('');
  expect(versions.getAttribute('title')).toContain('v1');
});

it('lets a tab-hosted editor disable automatic saves while retaining a manual draft', async () => {
  const actions = document.createElement('div');
  document.body.append(actions);
  try {
    render(
      <OfficeDocumentEditor
        documentId="word"
        name="发布说明.docx"
        actionsContainer={actions}
        onClose={() => {}}
      />
    );
    await enterWordEditing();
    const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
    const toggle = within(actions).getByRole('checkbox', { name: '自动保存' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    vi.useFakeTimers();
    editor.textContent = '只查看来源时保留的草稿';
    fireEvent.input(editor);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(editor.textContent).toBe('只查看来源时保留的草稿');
    expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
      false
    );
  } finally {
    vi.useRealTimers();
    actions.remove();
  }
});

it('moves the caret between adjacent DOCX paragraphs without a block-box interruption', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '第二段', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="连续编辑.docx" onClose={() => {}} />);
  await enterWordEditing();
  const first = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  const second = screen.getByRole('textbox', { name: '编辑第 2 段' });
  fireEvent.focus(first);
  const range = document.createRange();
  range.selectNodeContents(first);
  range.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(second);
  expect(window.getSelection()?.getRangeAt(0).collapsed).toBe(true);
});

it('splits a DOCX paragraph on Enter and focuses the inserted paragraph', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', style: 'Heading1', text: '前后', editable: true }
        ]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [
              { blockId: 'p1', type: 'paragraph', style: 'Heading1', text: '前', editable: true },
              { blockId: 'p2', type: 'paragraph', style: 'Normal', text: '后', editable: true }
            ]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="连续编辑.docx" onClose={() => {}} />);
  await enterWordEditing();
  const first = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(first);
  const range = document.createRange();
  range.setStart(first.firstChild!.firstChild!, 1);
  range.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  fireEvent.keyDown(first, { key: 'Enter' });
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setTextBody', blockId: 'p1', text: '前' },
          { type: 'insertParagraph', afterBlockId: 'p1', style: 'Normal', text: '后' }
        ]
      }),
      expect.any(String)
    )
  );
  const inserted = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  await waitFor(() => expect(document.activeElement).toBe(inserted));
});

it('opens a Word proposal beside the changed paragraph without applying it', async () => {
  vi.mocked(listOfficeProposals).mockResolvedValue([
    {
      proposalId: 'review-word',
      baseVersion: 1,
      proposalDigest: 'review-word-digest',
      status: 'pending',
      candidate: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '建议正文', editable: true }]
      }
    }
  ]);
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看此段落的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '此段落的 AI 修改' });
  expect(within(panel).getByText('建议正文')).toBeTruthy();
  expect(within(panel).getByRole('button', { name: /采纳整份提案/ })).toBeTruthy();
  expect(invokeOffice).not.toHaveBeenCalledWith('confirm', expect.anything(), expect.anything());
});

it('sends a version-bound partial Word confirmation for the reviewed paragraph', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '原文一', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '原文二', editable: true }
        ]
      }
    }
  };
  vi.mocked(listOfficeProposals).mockResolvedValue([
    {
      proposalId: 'review-word-partial',
      baseVersion: 1,
      proposalDigest: 'review-word-digest',
      status: 'pending',
      candidate: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '建议一', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '建议二', editable: true }
        ],
        commands: [
          { type: 'setTextBody', blockId: 'p1', text: '建议一' },
          { type: 'setTextBody', blockId: 'p2', text: '建议二' }
        ]
      }
    }
  ]);
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  const triggers = await screen.findAllByRole('button', { name: '查看此段落的 AI 修改' });
  fireEvent.click(triggers[0]);
  const panel = await screen.findByRole('region', { name: '此段落的 AI 修改' });
  fireEvent.click(within(panel).getByRole('button', { name: '仅采纳此段落' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'confirm',
      expect.objectContaining({
        proposalId: 'review-word-partial',
        proposalDigest: 'review-word-digest',
        baseVersion: 1,
        baseDigest: 'word-1',
        acceptedCommandIndexes: [0]
      }),
      expect.any(String)
    )
  );
});

it('opens a proposed Excel value from the changed cell', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '明细',
            rowCount: 1,
            cells: [{ cell: 'A1', value: '1200', rawValue: '1200' }]
          }
        ]
      }
    }
  };
  vi.mocked(listOfficeProposals).mockResolvedValue([
    {
      proposalId: 'review-sheet',
      baseVersion: 1,
      proposalDigest: 'review-sheet-digest',
      status: 'pending',
      candidate: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '明细',
            rowCount: 1,
            cells: [{ cell: 'A1', value: '1350', rawValue: '1350' }]
          }
        ]
      }
    }
  ]);
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看明细 A1 单元格的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '明细 A1 单元格的 AI 修改' });
  expect(within(panel).getByText('值：1350')).toBeTruthy();
  expect(within(panel).getByRole('button', { name: /采纳整份提案/ })).toBeTruthy();
});

it('sends a version-bound partial Excel value confirmation for the reviewed cell', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '明细',
            rowCount: 1,
            cells: [
              { cell: 'A1', value: '1200', rawValue: '1200' },
              { cell: 'B1', value: '300', rawValue: '300' }
            ]
          }
        ]
      }
    }
  };
  vi.mocked(listOfficeProposals).mockResolvedValue([
    {
      proposalId: 'review-sheet-partial',
      baseVersion: 1,
      proposalDigest: 'review-sheet-digest',
      status: 'pending',
      candidate: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '明细',
            rowCount: 1,
            cells: [
              { cell: 'A1', value: '1350', rawValue: '1350' },
              { cell: 'B1', value: '320', rawValue: '320' }
            ]
          }
        ],
        commands: [
          { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '1350' },
          { type: 'setTableCell', sheetId: 's1', cell: 'B1', value: '320' }
        ]
      }
    }
  ]);
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看明细 A1 单元格的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '明细 A1 单元格的 AI 修改' });
  fireEvent.click(within(panel).getByRole('button', { name: '仅采纳此单元格' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'confirm',
      expect.objectContaining({
        proposalId: 'review-sheet-partial',
        proposalDigest: 'review-sheet-digest',
        baseVersion: 1,
        baseDigest: 'word-1',
        acceptedCommandIndexes: [0]
      }),
      expect.any(String)
    )
  );
});

it('references a Shift range of Word paragraphs and supports Ctrl removal without editing text', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '开头', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '正文', editable: true },
          { blockId: 'p3', type: 'paragraph', text: '结尾', editable: true }
        ]
      }
    }
  };
  const onRequestAgentEdits = vi.fn<(selections: OfficeSelection[]) => void>();
  render(
    <OfficeDocumentEditor
      documentId="word"
      name="发布说明.docx"
      onClose={() => {}}
      onRequestAgentEdits={onRequestAgentEdits}
    />
  );
  await enterWordEditing();
  const first = await screen.findByRole('button', { name: '选中第 1 段以引用' });
  fireEvent.click(first);
  fireEvent.click(screen.getByRole('button', { name: '选中第 3 段以引用' }), {
    shiftKey: true
  });
  expect(
    screen.getByRole('button', { name: '选中第 2 段以引用' }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '引用 3 段' }));
  expect(onRequestAgentEdits).toHaveBeenCalledOnce();
  expect(onRequestAgentEdits.mock.calls[0]?.[0].map((item) => item.blockId)).toEqual([
    'p1',
    'p2',
    'p3'
  ]);
  expect(onRequestAgentEdits.mock.calls[0]?.[0].map((item) => [item.version, item.digest])).toEqual(
    [
      [1, 'word-1'],
      [1, 'word-1'],
      [1, 'word-1']
    ]
  );
  fireEvent.click(screen.getByRole('button', { name: '选中第 2 段以引用' }), {
    ctrlKey: true
  });
  fireEvent.click(screen.getByRole('button', { name: '引用 2 段' }));
  expect(onRequestAgentEdits.mock.calls[1]?.[0].map((item) => item.blockId)).toEqual(['p1', 'p3']);
  expect(screen.getByRole('textbox', { name: '编辑第 2 段' }).textContent).toBe('正文');
});

it('fits Word to its available width and keeps manual zoom and drafts stable across resize', async () => {
  let width = 430;
  let resize = () => {};
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('office-word-pages') ? width : 0;
    });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: () => void) {}
      observe(target: Element) {
        if (target.classList.contains('office-word-pages')) resize = this.callback;
      }
      unobserve() {}
      disconnect() {}
    }
  );
  try {
    const rendered = render(
      <OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />
    );
    await enterWordEditing();
    const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
    expect(screen.queryByRole('navigation', { name: '文档大纲' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '大纲' }));
    expect(screen.getByRole('navigation', { name: '文档大纲' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '大纲' }));
    const pages = rendered.container.querySelector<HTMLElement>('.office-word-pages')!;
    pages.style.paddingInline = '16px';
    pages.style.paddingLeft = '16px';
    pages.style.paddingRight = '16px';
    act(() => resize());
    const zoom = screen.getByRole('combobox', { name: '文档缩放' }) as HTMLSelectElement;
    expect(selectedOption(zoom)).toBe('适应宽度');
    expect(pages.style.getPropertyValue('--office-document-zoom')).toBe('0.5');
    fireEvent.click(screen.getByRole('checkbox', { name: '自动保存' }));
    fireEvent.focus(editor);
    editor.textContent = '尚未保存的正文';
    fireEvent.input(editor);
    await selectOption(zoom, '125%');
    expect(selectedOption(zoom)).toBe('125%');
    expect(pages.style.getPropertyValue('--office-document-zoom')).toBe('');
    expect(
      rendered.container
        .querySelector<HTMLElement>('.office-document-editor')
        ?.style.getPropertyValue('--office-document-zoom')
    ).toBe('1.25');
    width = 830;
    act(() => resize());
    expect(selectedOption(zoom)).toBe('125%');
    expect(editor.textContent).toBe('尚未保存的正文');
    await selectOption(zoom, '适应宽度');
    expect(pages.style.getPropertyValue('--office-document-zoom')).toBe('1');
    width = 0;
    act(() => resize());
    expect(pages.style.getPropertyValue('--office-document-zoom')).toBe('1');
    width = 430;
    act(() => resize());
    expect(pages.style.getPropertyValue('--office-document-zoom')).toBe('0.5');
    expect(screen.getByRole('textbox', { name: '编辑第 1 段' })).toBe(editor);
    expect(editor.textContent).toBe('尚未保存的正文');
    expect(
      vi
        .mocked(invokeOffice)
        .mock.calls.every(([operation]) => ['inspect', 'listoperations'].includes(operation))
    ).toBe(true);
  } finally {
    cleanup();
    clientWidth.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('starts another Word document in fit mode while preserving manual zoom through same-document refresh', async () => {
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  await selectOption(screen.getByRole('combobox', { name: '文档缩放' }), '125%');
  view = { ...view, version: 2, digest: 'word-2' };
  fireEvent.click(screen.getByRole('button', { name: '刷新文档' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '查看文档版本' }).getAttribute('title')).toContain(
      'v2'
    )
  );
  expect(selectedOption(screen.getByRole('combobox', { name: '文档缩放' }))).toBe('125%');
  view = {
    ...view,
    documentId: 'another-word',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p2', type: 'paragraph', text: '另一份文档', editable: true }]
      }
    }
  };
  rendered.rerender(
    <OfficeDocumentEditor documentId="another-word" name="另一份.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(selectedOption(screen.getByRole('combobox', { name: '文档缩放' }))).toBe('适应宽度');
});

it('compares saved versions without replacing the editable document and returns focus on close', async () => {
  view = { ...view, version: 3, digest: '3'.repeat(64) };
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) =>
    input.targetVersion
      ? {
          ...view,
          version: Number(input.targetVersion),
          digest: String(input.targetVersion).repeat(64),
          result: {
            inspect: {
              kind: 'docx',
              blocks: [
                { blockId: 'p1', type: 'paragraph', text: `保存内容 v${input.targetVersion}` }
              ]
            }
          }
        }
      : view
  );
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  await enterWordEditing();
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(screen.queryByRole('region', { name: '文档版本对比' })).toBeNull();
  const versions = screen.getByRole('button', { name: '查看文档版本' });
  fireEvent.click(versions);
  expect(await screen.findByText('已保存版本 v2 → v3')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: '编辑第 1 段' })).toBe(editor);
  expect(editor.textContent).toBe('正文');
  expect(versions.getAttribute('title')).toContain('v3');
  fireEvent.keyDown(screen.getByRole('spinbutton', { name: '原版本' }), { key: 'Escape' });
  expect(screen.queryByRole('region', { name: '文档版本对比' })).toBeNull();
  expect(document.activeElement).toBe(versions);
  expect(screen.getByRole('textbox', { name: '编辑第 1 段' })).toBe(editor);
  expect(
    vi
      .mocked(invokeOffice)
      .mock.calls.every(([operation]) => ['inspect', 'listoperations'].includes(operation))
  ).toBe(true);
});

it('opens the newly added worksheet and resets the cell address', async () => {
  const sheet = {
    sheetId: 's1',
    name: '数据',
    rowCount: 1,
    columnCount: 1,
    cells: [],
    window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
  };
  view = { ...view, format: 'xlsx', result: { inspect: { kind: 'xlsx', sheets: [sheet] } } };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact')
      view = {
        ...view,
        version: 2,
        digest: 'added',
        result: {
          inspect: { kind: 'xlsx', sheets: [sheet, { ...sheet, sheetId: 's2', name: 'Sheet2' }] }
        }
      };
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="工作表.xlsx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '添加工作表' }));
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Sheet2' }).getAttribute('aria-selected')).toBe('true')
  );
  expect((screen.getByRole('textbox', { name: '跳转到单元格' }) as HTMLInputElement).value).toBe(
    'A1'
  );
});

it('references a bounded Excel selection as one range, including cells outside the visible window', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '数据',
            rowCount: 200,
            columnCount: 30,
            cells: [],
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  };
  const onRequestAgentEdits = vi.fn<(selections: OfficeSelection[]) => void>();
  render(
    <OfficeDocumentEditor
      documentId="word"
      name="数据.xlsx"
      onClose={() => {}}
      onRequestAgentEdits={onRequestAgentEdits}
    />
  );
  const selection = await screen.findByRole('textbox', { name: '跳转到单元格' });
  fireEvent.change(selection, { target: { value: 'A1:B2' } });
  fireEvent.submit(selection.closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: '引用选中单元格' }));
  expect(onRequestAgentEdits.mock.calls[0]?.[0]).toEqual([
    expect.objectContaining({ sheetId: 's1', range: 'A1:B2', version: 1, digest: 'word-1' })
  ]);
  expect(
    onRequestAgentEdits.mock.calls[0]?.[0].every(
      (item) => item.sheetId === 's1' && item.version === 1 && item.digest === 'word-1'
    )
  ).toBe(true);
  fireEvent.change(selection, { target: { value: 'AA100:AB101' } });
  fireEvent.submit(selection.closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: '引用选中单元格' }));
  expect(onRequestAgentEdits.mock.calls[1]?.[0]).toEqual([
    expect.objectContaining({ sheetId: 's1', range: 'AA100:AB101', version: 1, digest: 'word-1' })
  ]);
  fireEvent.change(selection, { target: { value: 'A1:E4' } });
  fireEvent.submit(selection.closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: '引用选中单元格' }));
  expect(onRequestAgentEdits.mock.calls[2]?.[0]).toEqual([
    expect.objectContaining({ sheetId: 's1', range: 'A1:E4', version: 1, digest: 'word-1' })
  ]);
  expect(screen.getByText('将作为一个区域引用')).toBeTruthy();
  fireEvent.change(selection, { target: { value: 'A1:A5001' } });
  fireEvent.submit(selection.closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: '引用选中单元格' }));
  expect(onRequestAgentEdits.mock.calls[3]?.[0]).toEqual([
    expect.objectContaining({ sheetId: 's1', range: 'A1:A5001', version: 1, digest: 'word-1' })
  ]);
  expect(screen.queryByRole('toolbar', { name: '选区编辑' })).toBeNull();
  fireEvent.change(selection, { target: { value: 'B3' } });
  fireEvent.submit(selection.closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: '引用选中单元格' }));
  expect(onRequestAgentEdits.mock.calls[4]?.[0]).toEqual([
    expect.objectContaining({ sheetId: 's1', cell: 'B3', version: 1, digest: 'word-1' })
  ]);
  expect(onRequestAgentEdits).toHaveBeenCalledTimes(5);
});

it('loads a distant cell with the same baseline and preserves drafts across windows', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        partial: true,
        sheets: [
          {
            sheetId: 's31',
            name: '末表',
            rowCount: 1,
            columnCount: 1,
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 },
            cells: [{ cell: 'A1', value: '首格' }]
          }
        ]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'inspect' && input.target) {
      const target = input.target as { rowStart: number; columnStart: number };
      return {
        ...view,
        result: {
          inspect: {
            ...view.result!.inspect,
            sheets: [
              {
                ...view.result!.inspect!.sheets![0],
                window: { ...target, rowCount: 50, columnCount: 20 },
                cells: [{ cell: 'AZ1200', value: '远端原文', rawValue: '远端原文' }]
              }
            ]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="长表.xlsx" onClose={() => {}} />);
  const firstCell = await screen.findByRole('textbox', { name: '末表 A1' });
  fireEvent.click(screen.getByRole('checkbox', { name: '自动保存' }));
  fireEvent.change(firstCell, {
    target: { value: '首格草稿' }
  });
  const address = screen.getByRole('textbox', { name: '跳转到单元格' });
  fireEvent.change(address, { target: { value: 'AZ1200' } });
  fireEvent.submit(address.closest('form')!);
  const far = await screen.findByRole('textbox', { name: '末表 AZ1200' });
  await waitFor(() => expect((far as HTMLInputElement).value).toBe('远端原文'));
  expect(invokeOffice).toHaveBeenCalledWith('inspect', {
    documentId: 'word',
    target: { sheetId: 's31', rowStart: 1151, columnStart: 41, rowCount: 50, columnCount: 20 }
  });
  fireEvent.change(far, { target: { value: '远端草稿' } });
  fireEvent.change(address, { target: { value: 'A1' } });
  fireEvent.submit(address.closest('form')!);
  expect((screen.getByRole('textbox', { name: '末表 A1' }) as HTMLInputElement).value).toBe(
    '首格草稿'
  );
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setTableCell', sheetId: 's31', cell: 'A1', value: '首格草稿' },
          { type: 'setTableCell', sheetId: 's31', cell: 'AZ1200', value: '远端草稿' }
        ]
      }),
      expect.any(String)
    )
  );
});

it('merges paragraph format edits and keeps the same paragraph selected after saving', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  await selectOption(screen.getByRole('combobox', { name: '段落样式' }), '标题 1');
  fireEvent.click(screen.getByRole('button', { name: '段落加粗' }));
  await selectOption(screen.getByRole('combobox', { name: '段落对齐' }), '居中');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'setParagraphStyle',
            blockId: 'p1',
            style: 'Heading1',
            bold: true,
            align: 'center'
          }
        ]
      }),
      expect.any(String)
    )
  );
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: '段落样式' }).hasAttribute('disabled')).toBe(false)
  );
  expect(screen.queryByRole('button', { name: '删除段落' })).toBeNull();
});

it('inserts a native table through the same transaction API', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  fireEvent.click(screen.getByText('表格', { exact: true }));
  fireEvent.change(screen.getByRole('spinbutton', { name: '插入表格行数' }), {
    target: { value: 2 }
  });
  fireEvent.change(screen.getByRole('spinbutton', { name: '插入表格列数' }), {
    target: { value: 4 }
  });
  fireEvent.click(screen.getByRole('button', { name: '插入表格' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'insertTable', rows: 2, columns: 4, afterBlockId: 'p1' }]
      }),
      expect.any(String)
    )
  );
});

it('tracks native text selection and toggles only the selected rich Word run', async () => {
  view.result!.inspect!.blocks = [
    {
      blockId: 'p1',
      type: 'paragraph',
      text: 'A😀重点结束',
      editable: true,
      format: { italic: false },
      runs: [
        { text: 'A😀', format: { italic: false } },
        { text: '重点', format: { italic: true } },
        { text: '结束', format: { italic: false } }
      ]
    }
  ];
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const text = paragraph.querySelectorAll('span')[1]!.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 2);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  const italic = screen.getByRole('button', { name: '段落斜体' });
  expect(italic.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(italic);
  expect(italic.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(italic);
  expect(italic.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(italic);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setRunStyle', blockId: 'p1', start: 2, count: 2, italic: false }]
      }),
      expect.any(String)
    )
  );
  window.getSelection()!.removeAllRanges();
});

it('keeps inline-string text visible when selecting and editing a cell with an empty numeric cache', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '验证数据',
            rowCount: 1,
            cells: [{ cell: 'A1', value: '项目', rawValue: '' }]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="数据.xlsx" onClose={() => {}} />);
  const cell = await screen.findByRole('textbox', { name: '验证数据 A1' });
  fireEvent.focus(cell);
  expect((cell as HTMLInputElement).value).toBe('项目');
  const bar = screen.getByRole('textbox', { name: '单元格值或公式' });
  expect((bar as HTMLInputElement).value).toBe('项目');
  fireEvent.change(bar, { target: { value: '项目名称' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '项目名称' }]
      }),
      expect.any(String)
    )
  );
});

it('edits calculated formulas while keeping unmounted cell styling disabled', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's3',
            name: '数据',
            rowCount: 2,
            cells: [
              { cell: 'A1', value: '3', rawValue: '3' },
              {
                cell: 'B1',
                value: '6',
                formula: 'A1*2',
                calculation: 'calculated',
                format: { italic: true }
              }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  const resultCell = await screen.findByRole('textbox', { name: '数据 B1' });
  expect((resultCell as HTMLInputElement).value).toBe('6');
  fireEvent.focus(resultCell);
  expect((resultCell as HTMLInputElement).value).toBe('=A1*2');
  expect((screen.getByRole('textbox', { name: '单元格值或公式' }) as HTMLInputElement).value).toBe(
    '=A1*2'
  );
  fireEvent.change(screen.getByRole('textbox', { name: '单元格值或公式' }), {
    target: { value: '=A1*3' }
  });
  expect(screen.queryByRole('button', { name: '单元格加粗' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '单元格数字格式' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setCellFormula', sheetId: 's3', cell: 'B1', formula: 'A1*3' }]
      }),
      expect.any(String)
    )
  );
});

const styledSheetCapabilities = {
  formatCapabilities: [
    {
      format: 'xlsx',
      editable: true,
      commands: ['setTableCell', 'setCellFormula', 'setCellStyle', 'setRangeStyle']
    }
  ]
};

it('lights the cell style panel from engine capabilities and stages a single-cell style', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(styledSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's3',
            name: '数据',
            rowCount: 1,
            cells: [
              { cell: 'A1', value: '3', rawValue: '3' },
              { cell: 'B1', value: '6', rawValue: '6', format: { bold: true } }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  const bold = await screen.findByRole('button', { name: '单元格加粗' });
  expect(bold.getAttribute('aria-pressed')).toBe('false'); // A1 default-active, unstyled
  fireEvent.focus(screen.getByRole('textbox', { name: '数据 B1' }));
  expect(bold.getAttribute('aria-pressed')).toBe('true'); // committed style reflects
  const italic = screen.getByRole('button', { name: '单元格斜体' });
  expect(italic.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(italic);
  expect(italic.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setCellStyle', sheetId: 's3', cell: 'B1', style: { italic: true } }]
      }),
      expect.any(String)
    )
  );
});

it('stages range styling for a multi-cell selection and sends one setRangeStyle', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(styledSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '清单',
            rowCount: 2,
            cells: [
              { cell: 'A1', value: '列一', rawValue: '列一' },
              { cell: 'A2', value: '列二', rawValue: '列二' }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="清单.xlsx" onClose={() => {}} />);
  await screen.findByRole('button', { name: '单元格加粗' });
  const address = screen.getByRole('textbox', { name: '跳转到单元格' });
  fireEvent.change(address, { target: { value: 'A1:A2' } });
  fireEvent.submit(address.closest('form')!);
  const first = screen.getByRole('textbox', { name: '清单 A1' });
  expect(first.closest('td')?.dataset.inRange).toBe('true');
  expect(screen.getByRole('textbox', { name: '清单 A2' }).closest('td')?.dataset.inRange).toBe(
    'true'
  );
  fireEvent.click(screen.getByRole('button', { name: '单元格加粗' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setRangeStyle', sheetId: 's1', range: 'A1:A2', style: { bold: true } }]
      }),
      expect.any(String)
    )
  );
});

const filterSheetCapabilities = {
  formatCapabilities: [
    {
      format: 'xlsx',
      editable: true,
      commands: ['setTableCell', 'setCellFormula', 'filterRange']
    }
  ]
};

it('hides filtered rows in the grid and reports the actually visible extent', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(filterSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '台账',
            rowCount: 3,
            cells: [
              { cell: 'A1', value: '名字', rawValue: '名字' },
              { cell: 'A2', value: '乙', rawValue: '乙' },
              { cell: 'A3', value: '甲', rawValue: '甲' }
            ],
            hiddenRows: [2],
            filter: { range: 'A1:A3', column: 1, values: ['甲'] },
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  };
  const onRequestAgentEdits = vi.fn<(selections: OfficeSelection[]) => void>();
  render(
    <OfficeDocumentEditor
      documentId="word"
      name="台账.xlsx"
      onClose={() => {}}
      onRequestAgentEdits={onRequestAgentEdits}
    />
  );
  await screen.findByRole('textbox', { name: '台账 A1' });
  // Row 2 is hidden by the filter: its data stays readable in the model but the
  // grid never renders an editor for it.
  expect(screen.queryByRole('textbox', { name: '台账 A2' })).toBeNull();
  expect(screen.getByRole('textbox', { name: '台账 A3' })).toBeTruthy();
  expect(screen.getByText('筛选生效：A 列保留 甲 · 隐藏 1 行 · 数据未改写')).toBeTruthy();
  const address = screen.getByRole('textbox', { name: '跳转到单元格' });
  fireEvent.change(address, { target: { value: 'A1:A3' } });
  fireEvent.submit(address.closest('form')!);
  expect(screen.getByText('当前选区 A1:A3 · 3 格 · 筛选后实际可见 2 行')).toBeTruthy();
});

it('clears the active filter from the status line on its recorded range', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(filterSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '台账',
            rowCount: 2,
            cells: [
              { cell: 'A1', value: '名字', rawValue: '名字' },
              { cell: 'A2', value: '甲', rawValue: '甲' }
            ],
            hiddenRows: [],
            filter: { range: 'A1:B2', column: 1, values: ['甲'] },
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '清除筛选' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'filterRange', sheetId: 's1', range: 'A1:B2', values: null }]
      }),
      expect.any(String)
    )
  );
});

it('reports selection statistics over visible cells only, keeping errors out of the numeric math', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(filterSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '台账',
            rowCount: 5,
            cells: [
              { cell: 'A1', value: '项目', rawValue: '项目', kind: 'text' },
              { cell: 'A2', value: '10', rawValue: '10', kind: 'number' },
              { cell: 'A3', value: '#DIV/0!', rawValue: '#DIV/0!', kind: 'error' },
              { cell: 'B2', value: '2.5', rawValue: '2.5', kind: 'number' },
              // Row 4 is filtered out: its 99 must not reach any statistic.
              { cell: 'B4', value: '99', rawValue: '99', kind: 'number' }
            ],
            hiddenRows: [4],
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  const address = await screen.findByRole('textbox', { name: '跳转到单元格' });
  fireEvent.change(address, { target: { value: 'A1:B4' } });
  fireEvent.submit(address.closest('form')!);
  expect(
    screen.getByText(
      '选区统计 A1:B4 · 计数 4 · 数值计数 2 · 求和 12.5 · 平均 6.25 · 错误 1 格已排除数值统计 · 仅统计可见行'
    )
  ).toBeTruthy();
  // A single cell carries no range statistics.
  fireEvent.change(address, { target: { value: 'B2' } });
  fireEvent.submit(address.closest('form')!);
  expect(screen.queryByText(/^选区统计/)).toBeNull();
});

it('renders native charts from their cached values, gaps and empty charts included', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(filterSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's1',
            name: '销量',
            rowCount: 4,
            cells: [
              { cell: 'A2', value: '甲', rawValue: '甲', kind: 'text' },
              { cell: 'B2', value: '3', rawValue: '3', kind: 'number' }
            ],
            charts: [
              {
                anchor: 'E2',
                chartType: 'bar',
                title: '销量',
                categories: { range: 'A2:A4', values: ['甲', '乙', '丙'] },
                series: [
                  { name: '数量', range: 'B2:B4', values: ['3', '5', ''] },
                  { name: '', range: 'C2:C4', values: ['-1', '', '2'] }
                ]
              },
              {
                anchor: 'E18',
                chartType: 'pie',
                title: '',
                categories: null,
                series: [{ name: '空', range: 'D2:D4', values: ['', '', ''] }]
              }
            ],
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="销量.xlsx" onClose={() => {}} />);
  const charts = await screen.findByRole('region', { name: '工作表图表' });
  expect(screen.getByText('销量 · 柱形图 · 位于 E2')).toBeTruthy();
  const svg = charts.querySelector('svg.office-chart-svg')!;
  expect(svg).toBeTruthy();
  // Gaps stay gaps: four bars for six slots, plus the zero baseline line.
  expect(svg.querySelectorAll('rect').length).toBe(4);
  expect(svg.querySelectorAll('line').length).toBe(1);
  expect(screen.getByText('图表 2 · 饼图 · 位于 E18')).toBeTruthy();
  expect(screen.getByText('暂无缓存数据')).toBeTruthy();
  expect(screen.getByText('数量：B2:B4')).toBeTruthy();
  expect(screen.getByText('C2:C4')).toBeTruthy();
  expect(screen.getByText('图表按缓存值渲染，随源数据写入刷新')).toBeTruthy();
});

it('displays stored values through their number format while editing keeps the raw value', async () => {
  vi.mocked(fetchOfficeCapabilities).mockResolvedValue(styledSheetCapabilities);
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's3',
            name: '数据',
            rowCount: 2,
            cells: [
              { cell: 'A1', value: '0.25', rawValue: '0.25' },
              { cell: 'B1', value: '0.25', rawValue: '0.25', format: { numberFormat: '0%' } },
              {
                cell: 'C1',
                value: '44927',
                rawValue: '44927',
                format: { numberFormat: 'yyyy-mm-dd' }
              },
              { cell: 'D1', value: '1234.5', rawValue: '1234.5', format: { numberFormatId: 2 } },
              { cell: 'F1', value: '1234.5', rawValue: '1234.5', format: { numberFormatId: 4 } },
              { cell: 'G1', value: '1234.5', rawValue: '1234.5', format: { numberFormatId: 3 } },
              { cell: 'E1', value: '备注', rawValue: '备注', format: { numberFormat: '0.00%' } },
              { cell: 'B2', value: '0.25', rawValue: '0.25', format: { numberFormat: '0.00%' } }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  await screen.findByRole('button', { name: '单元格加粗' });
  // A1 is the default-active cell, so it keeps offering the raw stored value.
  expect((screen.getByRole('textbox', { name: '数据 A1' }) as HTMLInputElement).value).toBe('0.25');
  expect((screen.getByRole('textbox', { name: '数据 B1' }) as HTMLInputElement).value).toBe('25%');
  expect((screen.getByRole('textbox', { name: '数据 C1' }) as HTMLInputElement).value).toBe(
    '2023-01-01'
  );
  expect((screen.getByRole('textbox', { name: '数据 D1' }) as HTMLInputElement).value).toBe(
    '1234.50'
  );
  // Excel stores the grouping codes as builtin ids 3/4 — they display grouped.
  expect((screen.getByRole('textbox', { name: '数据 F1' }) as HTMLInputElement).value).toBe(
    '1,234.50'
  );
  expect((screen.getByRole('textbox', { name: '数据 G1' }) as HTMLInputElement).value).toBe(
    '1,235'
  );
  expect((screen.getByRole('textbox', { name: '数据 B2' }) as HTMLInputElement).value).toBe(
    '25.00%'
  );
  // Text cells and unknown-code cells never get a fake rendering.
  expect((screen.getByRole('textbox', { name: '数据 E1' }) as HTMLInputElement).value).toBe('备注');
  fireEvent.focus(screen.getByRole('textbox', { name: '数据 B1' }));
  expect((screen.getByRole('textbox', { name: '数据 B1' }) as HTMLInputElement).value).toBe('0.25');
  expect((screen.getByRole('textbox', { name: '单元格值或公式' }) as HTMLInputElement).value).toBe(
    '0.25'
  );
  fireEvent.change(screen.getByRole('textbox', { name: '单元格值或公式' }), {
    target: { value: '0.5' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTableCell', sheetId: 's3', cell: 'B1', number: 0.5 }]
      }),
      expect.any(String)
    )
  );
});

it('keeps an XLSX cell editable and visible while the previous save is in flight', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          { sheetId: 's1', name: '数据', rowCount: 1, cells: [{ cell: 'A1', value: '原值' }] }
        ]
      }
    }
  };
  let finishSave!: (saved: OfficeDocument) => void;
  const firstMutation = new Promise<OfficeDocument>((resolve) => {
    finishSave = resolve;
  });
  let writes = 0;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      if (++writes === 1) return firstMutation;
      view = { ...view, version: 3, digest: 'word-3' };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  const cell = (await screen.findByRole('textbox', { name: '数据 A1' })) as HTMLInputElement;
  fireEvent.change(cell, { target: { value: '第一笔' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('正在保存'));
  expect(cell.disabled).toBe(false);
  expect(
    (screen.getByRole('textbox', { name: '单元格值或公式' }) as HTMLInputElement).disabled
  ).toBe(false);
  fireEvent.change(cell, { target: { value: '第二笔' } });
  expect(cell.value).toBe('第二笔');
  await act(async () => {
    view = { ...view, version: 2, digest: 'word-2' };
    finishSave(view);
  });
  await waitFor(() => expect(cell.value).toBe('第二笔'));
  expect(screen.getByRole('status').textContent).toContain('等待保存');
});

it('does not present cached complex formulas as current or allow unsafe sheet renaming', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheetStructureEditable: false,
        sheetStructureReason: '存在公式引用',
        sheets: [
          {
            sheetId: 's1',
            name: '数据',
            rowCount: 1,
            cells: [
              { cell: 'B1', value: '旧缓存', formula: "'其他表'!A1", calculation: 'deferred' }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="台账.xlsx" onClose={() => {}} />);
  expect(
    ((await screen.findByRole('textbox', { name: '数据 B1' })) as HTMLInputElement).value
  ).toBe('待重算');
  expect(screen.getByRole('button', { name: '添加工作表' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '重命名工作表' })).toBeNull();
  expect(screen.queryByRole('button', { name: '删除工作表' })).toBeNull();
});

it('maps legacy Office extensions onto native editable formats', () => {
  expect(resolveOfficeDocumentFormat('论文.doc')).toBe('docx');
  expect(resolveOfficeDocumentFormat('台账.xls', 'xlsm')).toBe('xlsx');
  expect(resolveOfficeDocumentFormat('deck.pptm')).toBe('pptx');
  expect(resolveOfficeDocumentFormat('unknown.rtf')).toBeUndefined();
});

it('opens a converted .doc as Word and explains the layout may simplify', async () => {
  view = {
    ...view,
    format: 'docx',
    result: {
      inspect: {
        kind: 'docx',
        upgraded: true,
        sourceFormat: 'doc',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '旧文', editable: true }]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="论文.doc" onClose={() => {}} />);
  expect(await screen.findByText('已从旧版 .doc 升级为可编辑 DOCX，版式可能简化。')).toBeTruthy();
  await enterWordEditing();
  expect(screen.getByRole('textbox', { name: '编辑第 1 段' })).toBeTruthy();
});

function AnnotationHarness({
  name,
  onRequest
}: {
  name: string;
  onRequest: (selection: OfficeSelection, annotations?: OfficeModificationAnnotation[]) => void;
}) {
  const [notes, setNotes] = useState<OfficeModificationAnnotation[]>([]);
  return (
    <OfficeDocumentEditor
      documentId="word"
      name={name}
      onClose={() => {}}
      annotations={notes}
      onAddModificationAnnotation={(selection, text) => {
        const item: OfficeModificationAnnotation = {
          id: `note-${notes.length + 1}`,
          text,
          status: 'open',
          createdAt: 't',
          updatedAt: 't',
          selection
        };
        setNotes((current) => [...current, item]);
        return item;
      }}
      onRequestAgentEdit={onRequest}
    />
  );
}

it('lets a Word paragraph keep collaboration notes and only send them when asked', async () => {
  const onRequest = vi.fn();
  // Display position must not depend on an engine ID's spelling or number.
  const blockId = 'word-block-97f4c1';
  view.result!.inspect!.blocks![0]!.blockId = blockId;
  render(<AnnotationHarness name="原件.docx" onRequest={onRequest} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(screen.queryByRole('textbox', { name: new RegExp(blockId) })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '给 第 1 段 · 正文 添加批注' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  fireEvent.change(within(panel).getByRole('textbox', { name: '批注内容' }), {
    target: { value: '这段再压缩一些' }
  });
  fireEvent.click(within(panel).getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '批注 第 1 段 · 正文 1 条' })).toBeTruthy()
  );
  expect(onRequest).not.toHaveBeenCalled();
  fireEvent.click(within(panel).getByRole('button', { name: '交给 AI 修改' }));
  await waitFor(() => expect(onRequest).toHaveBeenCalled());
  expect(onRequest.mock.calls[0][0].blockId).toBe(blockId);
  expect(onRequest.mock.calls[0][0].format).toBe('docx');
  expect(
    onRequest.mock.calls[0][1]?.map((item: OfficeModificationAnnotation) => item.text)
  ).toEqual(['这段再压缩一些']);
});

it('lets an Excel cell keep collaboration notes and highlight an AI proposal', async () => {
  view = {
    ...view,
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        sheets: [
          {
            sheetId: 's9',
            name: '明细',
            rowCount: 1,
            cells: [{ cell: 'A1', value: '1200', rawValue: '1200' }]
          }
        ]
      }
    }
  };
  const onRequest = vi.fn();
  render(<AnnotationHarness name="台账.xlsx" onRequest={onRequest} />);
  fireEvent.focus(await screen.findByRole('textbox', { name: '明细 A1' }));
  fireEvent.click(screen.getByRole('button', { name: '给 明细 · A1 添加批注' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  fireEvent.change(within(panel).getByRole('textbox', { name: '批注内容' }), {
    target: { value: '改成百分比' }
  });
  fireEvent.click(within(panel).getByRole('button', { name: '保存并交给 AI' }));
  await waitFor(() => expect(onRequest).toHaveBeenCalled());
  expect(onRequest.mock.calls[0][0].cell).toBe('A1');
  expect(onRequest.mock.calls[0][0].sheetId).toBe('s9');
  expect(
    onRequest.mock.calls[0][1]?.map((item: OfficeModificationAnnotation) => item.text)
  ).toEqual(['改成百分比']);
});

it('stages Word run fonts and paragraph spacing through the existing commands', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  await selectOption(screen.getByRole('combobox', { name: '中文字体' }), '宋体');
  await selectOption(screen.getByRole('combobox', { name: '段落行距' }), '行距 150 %');
  await selectOption(screen.getByRole('combobox', { name: '首行缩进' }), '首行缩进 2 字');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setRunStyle', blockId: 'p1', fontEa: '宋体' },
          { type: 'setParagraphStyle', blockId: 'p1', lineSpacingPercent: 150, firstLineChars: 2 }
        ]
      }),
      expect.any(String)
    )
  );
});

it('toggles paragraph list membership through an immediate transaction', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  expect(screen.getByRole('button', { name: '项目符号列表' }).getAttribute('aria-pressed')).toBe(
    'false'
  );
  fireEvent.click(screen.getByRole('button', { name: '项目符号列表' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphList', blockId: 'p1', list: 'bullet' }]
      }),
      expect.any(String)
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '编号列表' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphList', blockId: 'p1', list: 'decimal' }]
      }),
      expect.any(String)
    )
  );
});

it('shows committed list markers without exposing them as editable text', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '第一点',
            editable: true,
            list: { kind: 'decimal', marker: '1.', number: 1, level: 0 }
          },
          { blockId: 'p2', type: 'paragraph', text: '普通段落', editable: true }
        ]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  const marker = await screen.findByText('1.');
  expect(marker.getAttribute('aria-hidden')).toBe('true');
  expect(marker.getAttribute('data-list-kind')).toBe('decimal');
  expect(marker.className).toContain('office-word-list-marker');
  expect(
    rendered.container.querySelector('[data-office-block="p2"] .office-word-list-marker')
  ).toBeNull();
  await enterWordEditing();
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(editor.textContent).toBe('第一点');
  expect(
    rendered.container.querySelector('[data-office-block="p1"] .office-word-list-marker')
      ?.textContent
  ).toBe('1.');
});

it('reflects committed list state in pressed buttons and toggles it off or across kinds', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '条目',
            editable: true,
            list: { kind: 'bullet', marker: '•', level: 0 }
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  expect(screen.getByRole('button', { name: '项目符号列表' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(screen.getByRole('button', { name: '编号列表' }).getAttribute('aria-pressed')).toBe(
    'false'
  );
  fireEvent.click(screen.getByRole('button', { name: '项目符号列表' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphList', blockId: 'p1', list: 'none' }]
      }),
      expect.any(String)
    )
  );
});

it('shifts the active paragraph list level within the engine range', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '条目',
            editable: true,
            list: { kind: 'decimal', marker: '1.', number: 1, level: 1 }
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  const deeper = screen.getByRole('button', { name: '增加列表层级' }) as HTMLButtonElement;
  const shallower = screen.getByRole('button', { name: '减少列表层级' }) as HTMLButtonElement;
  // Level 1 of the 0–8 range: both directions stay available.
  expect(deeper.disabled).toBe(false);
  expect(shallower.disabled).toBe(false);
  fireEvent.click(deeper);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphList', blockId: 'p1', list: 'decimal', level: 2 }]
      }),
      expect.any(String)
    )
  );
  fireEvent.click(shallower);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphList', blockId: 'p1', list: 'decimal', level: 0 }]
      }),
      expect.any(String)
    )
  );
});

it('disables level shifts at the range bounds and outside lists', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '顶层',
            editable: true,
            list: { kind: 'bullet', marker: '•', level: 0 }
          },
          {
            blockId: 'p2',
            type: 'paragraph',
            text: '深层',
            editable: true,
            list: { kind: 'bullet', marker: '▪', level: 8 }
          },
          { blockId: 'p3', type: 'paragraph', text: '普通', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  expect((screen.getByRole('button', { name: '减少列表层级' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect((screen.getByRole('button', { name: '增加列表层级' }) as HTMLButtonElement).disabled).toBe(
    false
  );
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑第 2 段' }));
  expect((screen.getByRole('button', { name: '增加列表层级' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑第 3 段' }));
  expect((screen.getByRole('button', { name: '增加列表层级' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect((screen.getByRole('button', { name: '减少列表层级' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});

it('indents list markers by level in reading and editing modes', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '一级',
            editable: true,
            list: { kind: 'bullet', marker: '•', level: 0 }
          },
          {
            blockId: 'p2',
            type: 'paragraph',
            text: '二级',
            editable: true,
            list: { kind: 'bullet', marker: '◦', level: 2 }
          }
        ]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(
      rendered.container.querySelector('[data-office-block="p2"] .office-word-list-marker')
    ).toBeTruthy()
  );
  const deep = rendered.container.querySelector(
    '[data-office-block="p2"] .office-word-list-marker'
  ) as HTMLElement;
  expect(deep.getAttribute('data-list-level')).toBe('2');
  expect(deep.style.marginInlineStart).toBe('3em');
  const shallow = rendered.container.querySelector(
    '[data-office-block="p1"] .office-word-list-marker'
  ) as HTMLElement;
  expect(shallow.getAttribute('data-list-level')).toBe('0');
  expect(shallow.style.marginInlineStart).toBe('');
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 2 段' });
  const deepEdit = rendered.container.querySelector(
    '[data-office-block="p2"] .office-word-list-marker'
  ) as HTMLElement;
  expect(deepEdit.getAttribute('data-list-level')).toBe('2');
  expect(deepEdit.style.marginInlineStart).toBe('3em');
});

it('stages a paragraph page break and saves it in one paragraph-format command', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  const breakButton = screen.getByRole('button', { name: '在此段前分页' });
  expect(breakButton.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(breakButton);
  await selectOption(screen.getByRole('combobox', { name: '段落行距' }), '行距 150 %');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'setParagraphStyle',
            blockId: 'p1',
            pageBreakBefore: true,
            lineSpacingPercent: 150
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('reflects a committed page break in the pressed button, the marker and the toggle-off command', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '新页起点',
            editable: true,
            pageBreakBefore: true
          },
          { blockId: 'p2', type: 'paragraph', text: '普通段落', editable: true }
        ]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(
      rendered.container.querySelector('[data-office-block="p1"] .office-word-page-break')
    ).toBeTruthy()
  );
  expect(
    rendered.container.querySelector('[data-office-block="p1"] .office-word-page-break')
      ?.textContent
  ).toContain('分页符');
  expect(
    rendered.container.querySelector('[data-office-block="p2"] .office-word-page-break')
  ).toBeNull();
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  expect(screen.getByRole('button', { name: '在此段前分页' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  fireEvent.click(screen.getByRole('button', { name: '在此段前分页' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setParagraphStyle', blockId: 'p1', pageBreakBefore: false }]
      }),
      expect.any(String)
    )
  );
});

it('applies header and footer decorations from the page furniture in one transaction', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.change(screen.getByRole('textbox', { name: '页眉文本' }), {
    target: { value: '公司文件' }
  });
  await selectOption(screen.getByRole('combobox', { name: '页眉对齐' }), '居中');
  fireEvent.click(screen.getByRole('checkbox', { name: '显示页码' }));
  // Header and footer furniture each carry an apply entry; both fire the same
  // section transaction, so exercising the first one is enough.
  fireEvent.click(screen.getAllByRole('button', { name: '应用页眉页脚' })[0]);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '公司文件', align: 'center', pageNumbers: false },
            footer: { text: '', align: 'center', pageNumbers: true }
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('repeats committed decorations on every page and keeps them out of reading mode', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '首页', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '次页', editable: true, pageBreakBefore: true }
        ],
        decorations: {
          header: { text: '公司文件', align: 'center', pageNumbers: false },
          footer: { text: '', align: 'left', pageNumbers: true },
          firstHeader: null,
          firstFooter: null,
          evenHeader: null,
          evenFooter: null,
          differentFirstPage: false,
          evenAndOddHeaders: false
        }
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(
      rendered.container.querySelectorAll('.office-word-decoration.is-committed.is-header')
    ).toHaveLength(2)
  );
  expect(
    rendered.container.querySelectorAll('.office-word-decoration.is-committed.is-footer')
  ).toHaveLength(2);
  const header = rendered.container.querySelector(
    '.office-word-decoration.is-committed.is-header'
  ) as HTMLElement;
  expect(header.textContent).toBe('公司文件');
  expect(header.style.textAlign).toBe('center');
  const footer = rendered.container.querySelector(
    '.office-word-decoration.is-committed.is-footer'
  ) as HTMLElement;
  expect(footer.textContent).toBe(' N');
  // Reading mode carries no editable page-furniture entries.
  expect(screen.queryByRole('group', { name: '页眉设置' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: '页脚文本' })).toBeNull();
});

it('applies 首页不同 with the first-page pair in the same section transaction', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.change(screen.getByRole('textbox', { name: '页眉文本' }), {
    target: { value: '默认页眉' }
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '首页不同' }));
  fireEvent.change(screen.getByRole('textbox', { name: '首页页眉文本' }), {
    target: { value: '首页专用' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '首页页脚文本' }), {
    target: { value: '首页页脚' }
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '首页显示页码' }));
  fireEvent.click(screen.getAllByRole('button', { name: '应用页眉页脚' })[0]);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '默认页眉', align: 'center', pageNumbers: false },
            footer: null,
            differentFirstPage: true,
            firstHeader: { text: '首页专用', align: 'center', pageNumbers: false },
            firstFooter: { text: '首页页脚', align: 'center', pageNumbers: true }
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('renders the first-page header on page 1 only when 首页不同 is committed', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '首页', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '次页', editable: true, pageBreakBefore: true }
        ],
        decorations: {
          header: { text: '默认页眉', align: 'left', pageNumbers: false },
          footer: null,
          firstHeader: { text: '首页专用', align: 'center', pageNumbers: false },
          firstFooter: null,
          evenHeader: null,
          evenFooter: null,
          differentFirstPage: true,
          evenAndOddHeaders: false
        }
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(
      rendered.container.querySelectorAll('.office-word-decoration.is-committed.is-header')
    ).toHaveLength(2)
  );
  const headers = rendered.container.querySelectorAll(
    '.office-word-decoration.is-committed.is-header'
  );
  // Page 1 carries the first reference and is marked as the first variant;
  // page 2 keeps the default one.
  expect(headers[0].className).toContain('is-first');
  expect(headers[0].textContent).toBe('首页专用');
  expect(headers[1].textContent).toBe('默认页眉');
  expect(headers[1].className).not.toContain('is-first');
});

it('applies 奇偶不同 with the even-page pair in the same section transaction', async () => {
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.change(screen.getByRole('textbox', { name: '页眉文本' }), {
    target: { value: '默认页眉' }
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '奇偶不同' }));
  fireEvent.change(screen.getByRole('textbox', { name: '偶数页页眉文本' }), {
    target: { value: '偶数页专用' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '偶数页页脚文本' }), {
    target: { value: '偶数页页脚' }
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '偶数页显示页码' }));
  fireEvent.click(screen.getAllByRole('button', { name: '应用页眉页脚' })[0]);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '默认页眉', align: 'center', pageNumbers: false },
            footer: null,
            evenAndOddHeaders: true,
            evenHeader: { text: '偶数页专用', align: 'center', pageNumbers: false },
            evenFooter: { text: '偶数页页脚', align: 'center', pageNumbers: true }
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('renders the even-page header on even pages only when 奇偶不同 is committed', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '首页', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '次页', editable: true, pageBreakBefore: true },
          { blockId: 'p3', type: 'paragraph', text: '三页', editable: true, pageBreakBefore: true }
        ],
        decorations: {
          header: { text: '默认页眉', align: 'left', pageNumbers: false },
          footer: null,
          firstHeader: null,
          firstFooter: null,
          evenHeader: { text: '偶数页专用', align: 'center', pageNumbers: false },
          evenFooter: null,
          differentFirstPage: false,
          evenAndOddHeaders: true
        }
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(
      rendered.container.querySelectorAll('.office-word-decoration.is-committed.is-header')
    ).toHaveLength(3)
  );
  const headers = rendered.container.querySelectorAll(
    '.office-word-decoration.is-committed.is-header'
  );
  // Odd pages keep the default header; the even page switches to the even
  // reference and is marked as the even variant.
  expect(headers[0].textContent).toBe('默认页眉');
  expect(headers[0].className).not.toContain('is-even');
  expect(headers[1].className).toContain('is-even');
  expect(headers[1].textContent).toBe('偶数页专用');
  expect(headers[2].textContent).toBe('默认页眉');
  expect(headers[2].className).not.toContain('is-even');
});

it('lists a paragraph in the outline once it is saved as a heading', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [
              { blockId: 'p1', type: 'paragraph', text: '正文', editable: true, style: 'Heading1' }
            ]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="原件.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  const outline = screen.getByRole('navigation', { name: '文档大纲' });
  expect(within(outline).getByText('暂无目录。将段落设为标题样式后，会在这里显示。')).toBeTruthy();
  await selectOption(screen.getByRole('combobox', { name: '段落样式' }), '标题 1');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(within(outline).getByRole('button', { name: '正文' })).toBeTruthy());
  expect(within(outline).queryByText('暂无目录。将段落设为标题样式后，会在这里显示。')).toBeNull();
});

/** W-05: a 2×2 table with committed cell text for structural edit tests. */
function tableView(): OfficeDocument {
  return {
    documentId: 'word',
    version: 1,
    digest: 'word-1',
    format: 'docx',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '表格前', editable: true },
          {
            blockId: 'p2',
            type: 'cell',
            table: 't1',
            row: 0,
            column: 0,
            text: '甲',
            editable: true
          },
          { blockId: 'p3', type: 'cell', table: 't1', row: 0, column: 1, text: '', editable: true },
          {
            blockId: 'p4',
            type: 'cell',
            table: 't1',
            row: 1,
            column: 0,
            text: '乙',
            editable: true
          },
          { blockId: 'p5', type: 'cell', table: 't1', row: 1, column: 1, text: '', editable: true },
          {
            blockId: 't1',
            type: 'table',
            rows: 2,
            columns: 2,
            columnWidths: [1418, 1418],
            rowHeights: [null, 1134]
          }
        ]
      }
    }
  };
}
const lastTransact = () =>
  vi
    .mocked(invokeOffice)
    .mock.calls.filter(([operation]) => operation === 'transact')
    .at(-1);

it('shows table structure tools for a selected cell and inserts rows and columns', async () => {
  view = tableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  // Paragraph selection shows no table tools.
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  expect(screen.queryByRole('toolbar', { name: '表格 t1 结构' })).toBeNull();
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  fireEvent.click(within(tools).getByRole('button', { name: '下方插入行' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'insertTableRow', tableId: 't1', atRow: 1 }]
    })
  );
  fireEvent.click(within(tools).getByRole('button', { name: '右侧插入列' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'insertTableColumn', tableId: 't1', atColumn: 1 }]
    })
  );
});

it('confirms before deleting a non-empty row and sends nothing on cancel', async () => {
  view = tableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  const before = vi.mocked(invokeOffice).mock.calls.length;
  fireEvent.click(within(tools).getByRole('button', { name: '删除本行' }));
  const status = within(tools).getByRole('status');
  expect(status.textContent).toContain('删除本行将丢弃 1 个非空单元格');
  expect(vi.mocked(invokeOffice).mock.calls.length).toBe(before);
  fireEvent.click(within(tools).getByRole('button', { name: '取消删除' }));
  expect(within(tools).queryByRole('status')).toBeNull();
  expect(vi.mocked(invokeOffice).mock.calls.length).toBe(before);
  fireEvent.click(within(tools).getByRole('button', { name: '删除本行' }));
  fireEvent.click(within(tools).getByRole('button', { name: '确认删除本行' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'deleteTableRow', tableId: 't1', row: 0 }]
    })
  );
});

it('deletes an empty column immediately and states column impact separately', async () => {
  view = tableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 2 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  fireEvent.click(within(tools).getByRole('button', { name: '删除本列' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'deleteTableColumn', tableId: 't1', column: 1 }]
    })
  );
  expect(within(tools).queryByRole('status')).toBeNull();
});

/** W-05: an imported table with horizontal and vertical merges plus
 * committed sizes, as the backend now reports them. */
function mergedTableView(): OfficeDocument {
  return {
    documentId: 'word',
    version: 1,
    digest: 'word-1',
    format: 'docx',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '表格前', editable: true },
          {
            blockId: 'p2',
            type: 'cell',
            table: 't1',
            row: 0,
            column: 0,
            text: '上',
            editable: true,
            rowSpan: 2
          },
          {
            blockId: 'p3',
            type: 'cell',
            table: 't1',
            row: 0,
            column: 1,
            text: '甲',
            editable: true
          },
          {
            blockId: 'p4',
            type: 'cell',
            table: 't1',
            row: 0,
            column: 2,
            text: '横并',
            editable: true,
            columnSpan: 2
          },
          {
            blockId: 'p5',
            type: 'cell',
            table: 't1',
            row: 1,
            column: 0,
            text: '下余',
            editable: true,
            continuation: true
          },
          {
            blockId: 'p6',
            type: 'cell',
            table: 't1',
            row: 1,
            column: 1,
            text: '乙',
            editable: true
          },
          {
            blockId: 'p7',
            type: 'cell',
            table: 't1',
            row: 1,
            column: 2,
            text: '丙',
            editable: true
          },
          {
            blockId: 'p8',
            type: 'cell',
            table: 't1',
            row: 1,
            column: 3,
            text: '丁',
            editable: true
          },
          {
            blockId: 't1',
            type: 'table',
            rows: 2,
            columns: 4,
            columnWidths: [1418, 1418, 1418, 1418],
            rowHeights: [null, null]
          }
        ]
      }
    }
  };
}

it('renders merged cells as spans instead of extra cells, in both modes', async () => {
  // Reading mode: no toolbar, but the grid geometry must already be true.
  view = mergedTableView();
  const reading = render(
    <OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(reading.container.querySelector('table.office-word-table')).toBeTruthy()
  );
  const readingGrid = reading.container.querySelector<HTMLTableElement>('table.office-word-table')!;
  expect(readingGrid.rows[0]!.cells).toHaveLength(3);
  expect(readingGrid.rows[0]!.cells[0]!.rowSpan).toBe(2);
  expect(readingGrid.rows[0]!.cells[2]!.colSpan).toBe(2);
  expect(readingGrid.rows[1]!.cells).toHaveLength(3);
  // Continuation content renders inside the anchor cell, not as a new cell.
  expect(readingGrid.rows[0]!.cells[0]!.textContent).toContain('下余');
  expect(readingGrid.rows[0]!.cells[0]!.textContent).toContain('上');
  reading.unmount();

  view = mergedTableView();
  const editing = render(
    <OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  await waitFor(() =>
    expect(editing.container.querySelector('table.office-word-table')).toBeTruthy()
  );
  const grid = editing.container.querySelector<HTMLTableElement>('table.office-word-table')!;
  const firstRow = grid.rows[0]!;
  expect(firstRow.cells).toHaveLength(3);
  expect(firstRow.cells[0]!.rowSpan).toBe(2);
  expect(grid.rows[1]!.cells).toHaveLength(3);
  // The continuation paragraph is still an addressable textbox in the merged
  // region.
  expect(
    within(firstRow.cells[0] as HTMLElement).getByRole('textbox', {
      name: '编辑表格 t1 第 2 行第 1 列'
    })
  ).toBeTruthy();
});

it('applies column widths and row heights from the table toolbar', async () => {
  view = tableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  const width = within(tools).getByRole('textbox', { name: '列宽（厘米）' });
  const height = within(tools).getByRole('textbox', { name: '行高（厘米）' });
  // Committed sizes surface in centimetres; an auto row shows the placeholder.
  expect((width as HTMLInputElement).value).toBe('2.5');
  expect((height as HTMLInputElement).placeholder).toBe('自动');
  fireEvent.change(width, { target: { value: '3' } });
  fireEvent.blur(width);
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'setColumnWidth', tableId: 't1', column: 0, widthDxa: 1701 }]
    })
  );
  fireEvent.change(height, { target: { value: '2' } });
  fireEvent.blur(height);
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'setRowHeight', tableId: 't1', row: 0, heightDxa: 1134 }]
    })
  );
  // Nonsense input is ignored, not sent.
  const before = vi.mocked(invokeOffice).mock.calls.length;
  fireEvent.change(width, { target: { value: '很宽' } });
  fireEvent.blur(width);
  expect(vi.mocked(invokeOffice).mock.calls.length).toBe(before);
});

it('merges right immediately with one non-empty cell and confirms multi-content merges', async () => {
  view = tableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  // Only 甲 is non-empty in (0,0)-(0,1): merge happens without a prompt.
  fireEvent.click(within(tools).getByRole('button', { name: '向右合并' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 1 }
      ]
    })
  );
  expect(within(tools).queryByRole('status')).toBeNull();
  // Merging down covers 甲 and 乙: two non-empty cells ask first.
  fireEvent.click(within(tools).getByRole('button', { name: '向下合并' }));
  const status = within(tools).getByRole('status');
  expect(status.textContent).toContain('合并将把 2 个非空单元格的内容合并为多段');
  fireEvent.click(within(tools).getByRole('button', { name: '取消合并' }));
  expect(within(tools).queryByRole('status')).toBeNull();
  fireEvent.click(within(tools).getByRole('button', { name: '向下合并' }));
  fireEvent.click(within(tools).getByRole('button', { name: '确认合并' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 1, toColumn: 0 }
      ]
    })
  );
});

it('extends merge gestures to the neighbour extent and blocks merged-adjacent cells', async () => {
  view = mergedTableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  // 甲 merges right across the two-column 横并 cell: the region reaches the
  // neighbour's full extent, not just the next column. Both cells hold text,
  // so the merge goes through the confirm step.
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 2 列' }));
  let tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  fireEvent.click(within(tools).getByRole('button', { name: '向右合并' }));
  fireEvent.click(within(tools).getByRole('button', { name: '确认合并' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 1, toRow: 0, toColumn: 3 }
      ]
    })
  );
  // A vertically merged anchor cannot extend its region further.
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  expect(
    (within(tools).getByRole('button', { name: '向右合并' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(
    (within(tools).getByRole('button', { name: '向下合并' }) as HTMLButtonElement).disabled
  ).toBe(true);
  // 乙 has no row below and 丙 is a plain neighbour: down stays disabled,
  // right still works column-wise.
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 2 行第 2 列' }));
  expect(
    (within(tools).getByRole('button', { name: '向下合并' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(within(tools).getByRole('button', { name: '向右合并' }));
  fireEvent.click(within(tools).getByRole('button', { name: '确认合并' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 1, fromColumn: 1, toRow: 1, toColumn: 2 }
      ]
    })
  );
  // Continuation cells are not merge anchors; split must target the top.
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 2 行第 1 列' }));
  expect(
    (within(tools).getByRole('button', { name: '向右合并' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(
    (within(tools).getByRole('button', { name: '拆分单元格' }) as HTMLButtonElement).disabled
  ).toBe(true);
});

it('splits a merged anchor back into grid cells from the toolbar', async () => {
  view = mergedTableView();
  render(<OfficeDocumentEditor documentId="word" name="台账.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' }));
  const tools = screen.getByRole('toolbar', { name: '表格 t1 结构' });
  fireEvent.click(within(tools).getByRole('button', { name: '拆分单元格' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'splitTableCell', tableId: 't1', row: 0, column: 0 }]
    })
  );
  // A horizontally merged anchor splits at its own column.
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 1 行第 3 列' }));
  fireEvent.click(within(tools).getByRole('button', { name: '拆分单元格' }));
  await waitFor(() =>
    expect(lastTransact()?.[1]).toMatchObject({
      commands: [{ type: 'splitTableCell', tableId: 't1', row: 0, column: 2 }]
    })
  );
  // Plain cells offer no split.
  fireEvent.focus(screen.getByRole('textbox', { name: '编辑表格 t1 第 2 行第 2 列' }));
  expect(
    (within(tools).getByRole('button', { name: '拆分单元格' }) as HTMLButtonElement).disabled
  ).toBe(true);
});

it('restores Word content without automatically committing the recovered draft', async () => {
  const { EditorDraftScope, editorDraftKey } = await import('./editorDraftStorage');
  const key = editorDraftKey('word-recovery-test', 'office:word');
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 1,
      data: {
        baseline: view,
        draft: {
          staged: { 'block:p1': [{ type: 'setTextBody', blockId: 'p1', text: 'recovered Word' }] },
          values: { 'block:p1': 'recovered Word' }
        },
        inFlight: { staged: {}, values: {} },
        sourceRebasePending: false
      }
    })
  );
  try {
    render(
      <EditorDraftScope.Provider value="word-recovery-test">
        <OfficeDocumentEditor documentId="word" name="a.docx" onClose={() => {}} />
      </EditorDraftScope.Provider>
    );
    await screen.findByText('已恢复未保存草稿');
    expect((await screen.findByRole('textbox', { name: '编辑第 1 段' })).textContent).toBe(
      'recovered Word'
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1400));
    });
    expect(vi.mocked(invokeOffice).mock.calls.some(([op]) => op === 'transact')).toBe(false);
  } finally {
    localStorage.removeItem(key);
  }
});

it('opens Word in reading mode with no writable entry until editing is requested', async () => {
  render(
    <OfficeDocumentEditor
      documentId="word"
      name="发布说明.docx"
      onClose={() => {}}
      onRequestAgentEdits={vi.fn()}
      onAddModificationAnnotation={(selection, text) => ({
        id: 'note-1',
        text,
        status: 'open',
        createdAt: 't',
        updatedAt: 't',
        selection
      })}
    />
  );
  // Static reading surface: committed text, no textbox, no format toolbar.
  const paragraph = await screen.findByText('正文');
  expect(paragraph.getAttribute('data-reading')).toBe('true');
  expect(paragraph.tagName).toBe('P');
  expect(screen.queryByRole('textbox', { name: '编辑第 1 段' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '段落样式' })).toBeNull();
  // Explicit non-manual-write affordances remain available while reading.
  expect(screen.getByRole('button', { name: '选中第 1 段以引用' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '给 第 1 段 · 正文 添加批注' })).toBeTruthy();
  // Find stays; replace does not exist in reading mode.
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  expect(screen.getByRole('search', { name: '查找文档文字' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '替换内容' })).toBeNull();
  expect(screen.queryByRole('button', { name: /全部替换/ })).toBeNull();
  // Entering edit mode reveals the real textbox and flips the toggle.
  const enter = screen.getByRole('button', { name: '进入编辑' });
  expect(enter.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(enter);
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(editor.textContent).toBe('正文');
  expect(screen.getByRole('button', { name: '切换为阅读' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(
    within(screen.getByRole('search', { name: '查找替换文档文字' })).getByRole('textbox', {
      name: '替换内容'
    })
  ).toBeTruthy();
});

it('switches back to reading while keeping a staged draft visible and savable', async () => {
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  await enterWordEditing();
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  editor.textContent = '未保存草稿';
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole('button', { name: '切换为阅读' }));
  // The draft is preserved and rendered statically; no writable entry returns.
  expect(screen.getByText('未保存草稿').getAttribute('data-reading')).toBe('true');
  expect(screen.queryByRole('textbox', { name: '编辑第 1 段' })).toBeNull();
  // The save affordance stays available for the staged draft.
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTextBody', blockId: 'p1', text: '未保存草稿' }]
      }),
      expect.any(String)
    )
  );
});

/** FLOW-AT-09: pastes carry only the plain-text flavor of the clipboard —
 * rich markup and anything executable in it never reach the document. */
function pasteClipboard(element: HTMLElement, plain: string, html: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? plain : type === 'text/html' ? html : '')
    }
  });
  fireEvent(element, event);
}

it('pastes only the plain-text flavor of a rich clipboard, never its markup or scripts', async () => {
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  await enterWordEditing();
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(editor);
  const caret = document.createRange();
  caret.selectNodeContents(editor);
  caret.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  pasteClipboard(
    editor,
    '外来纯文本',
    '<meta charset="utf-8"><b>外来纯文本</b><script>window.__pastePwned = 1</script>' +
      '<img src=x onerror="window.__pastePwned = 2">'
  );
  expect(editor.textContent).toBe('正文外来纯文本');
  expect(editor.querySelector('script, img, b')).toBeNull();
  expect((window as unknown as { __pastePwned?: unknown }).__pastePwned).toBeUndefined();
  // One paste stages exactly one command, so one undo reverts the whole paste.
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTextBody', blockId: 'p1', text: '正文外来纯文本' }]
      }),
      expect.any(String)
    )
  );
});

it('normalizes multi-line pastes to plain newlines and keeps the round-trip consistent', async () => {
  const pasted = '正文第一行\n第二行\n第三行';
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [{ blockId: 'p1', type: 'paragraph', text: pasted, editable: true }]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  await enterWordEditing();
  const editor = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(editor);
  const caret = document.createRange();
  caret.selectNodeContents(editor);
  caret.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
  // CRLF and lone CR both fold to \n; the HTML flavor is ignored entirely.
  pasteClipboard(editor, '第一行\r\n第二行\r第三行', '<p>第一行</p><p>第二行</p><p>第三行</p>');
  expect(editor.textContent).toBe(pasted);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTextBody', blockId: 'p1', text: pasted }]
      }),
      expect.any(String)
    )
  );
  // The saved revision reopens with the same text — no silent rewrites.
  await waitFor(() => expect(editor.textContent).toBe(pasted));
});

it('resets to reading mode when another Word document opens', async () => {
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="a.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  view = {
    ...view,
    documentId: 'other',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '另一份正文', editable: true }]
      }
    }
  };
  rendered.rerender(<OfficeDocumentEditor documentId="other" name="b.docx" onClose={() => {}} />);
  const paragraph = await screen.findByText('另一份正文');
  expect(paragraph.getAttribute('data-reading')).toBe('true');
  expect(screen.queryByRole('textbox', { name: '编辑第 1 段' })).toBeNull();
  expect(screen.getByRole('button', { name: '进入编辑' }).getAttribute('aria-pressed')).toBe(
    'false'
  );
});

/** W-02: paragraph merge/delete gestures. Caret sits at the start of a
 * paragraph editor — inside a run span when runs exist, else at the
 * content start (empty paragraphs render no span). */
function caretAtStart(editor: HTMLElement) {
  fireEvent.focus(editor);
  const range = document.createRange();
  const text = editor.querySelector('span')?.firstChild;
  if (text) range.setStart(text, 0);
  else range.selectNodeContents(editor);
  range.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
}

it('merges a paragraph into the previous one on Backspace at its start', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '第二段', editable: true }
        ]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [{ blockId: 'p1', type: 'paragraph', text: '第一段第二段', editable: true }]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="合并段落.docx" onClose={() => {}} />);
  await enterWordEditing();
  const second = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  caretAtStart(second);
  fireEvent.keyDown(second, { key: 'Backspace' });
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setTextBody', blockId: 'p1', text: '第一段第二段' },
          { type: 'deleteParagraph', blockId: 'p2' }
        ]
      }),
      expect.any(String)
    )
  );
  // The saved document now has one paragraph and the caret lands at the
  // junction: right after the kept paragraph's former text.
  expect(screen.queryByRole('textbox', { name: '编辑第 2 段' })).toBeNull();
  const merged = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  await waitFor(() => expect(document.activeElement).toBe(merged));
  const selection = window.getSelection()!;
  expect(selection.rangeCount).toBe(1);
  const caret = selection.getRangeAt(0);
  const prefix = document.createRange();
  prefix.selectNodeContents(merged);
  prefix.setEnd(caret.startContainer, caret.startOffset);
  expect(prefix.toString()).toBe('第一段');
});

it('deletes an empty paragraph with Backspace without touching its neighbor', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '', editable: true }
        ]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [{ blockId: 'p1', type: 'paragraph', text: '第一段', editable: true }]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="空段落.docx" onClose={() => {}} />);
  await enterWordEditing();
  const empty = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  caretAtStart(empty);
  fireEvent.keyDown(empty, { key: 'Backspace' });
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({ commands: [{ type: 'deleteParagraph', blockId: 'p2' }] }),
      expect.any(String)
    )
  );
  const first = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  expect(first.textContent).toBe('第一段');
  await waitFor(() => expect(document.activeElement).toBe(first));
});

it('carries a staged paragraph draft into the merge transaction', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '第二段', editable: true }
        ]
      }
    }
  };
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact') {
      view = {
        ...view,
        version: 2,
        digest: 'word-2',
        result: {
          inspect: {
            kind: 'docx',
            blocks: [{ blockId: 'p1', type: 'paragraph', text: '第一段未保存草稿', editable: true }]
          }
        }
      };
    }
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="带草稿合并.docx" onClose={() => {}} />);
  await enterWordEditing();
  const second = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  second.textContent = '未保存草稿';
  fireEvent.input(second);
  caretAtStart(second);
  fireEvent.keyDown(second, { key: 'Backspace' });
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setTextBody', blockId: 'p2', text: '未保存草稿' },
          { type: 'setTextBody', blockId: 'p1', text: '第一段未保存草稿' },
          { type: 'deleteParagraph', blockId: 'p2' }
        ]
      }),
      expect.any(String)
    )
  );
});

it('refuses to merge a paragraph anchored by an open annotation and explains why', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '第二段', editable: true }
        ]
      }
    }
  };
  render(
    <OfficeDocumentEditor
      documentId="word"
      name="批注保护.docx"
      onClose={() => {}}
      annotations={[
        {
          id: 'note-1',
          text: '保留此段',
          status: 'open',
          createdAt: 't',
          updatedAt: 't',
          selection: {
            documentId: 'word',
            version: 1,
            digest: 'word-1',
            format: 'docx',
            name: '批注保护.docx',
            label: '第 2 段 · 第二段',
            blockId: 'p2'
          }
        }
      ]}
    />
  );
  await enterWordEditing();
  const second = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  caretAtStart(second);
  fireEvent.keyDown(second, { key: 'Backspace' });
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
  expect(document.querySelector('.office-word-structure-notice')?.textContent).toContain(
    '未处理的批注'
  );
});

it('leaves the first paragraph and table cells untouched on Backspace at start', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 't1', type: 'table', rows: 1, columns: 1 },
          {
            blockId: 'c1',
            type: 'cell',
            table: 't1',
            row: 0,
            column: 0,
            text: '单元格',
            editable: true
          },
          { blockId: 'p2', type: 'paragraph', text: '表后段落', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="边界.docx" onClose={() => {}} />);
  await enterWordEditing();
  // The first paragraph has nothing before it.
  const first = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  caretAtStart(first);
  fireEvent.keyDown(first, { key: 'Backspace' });
  // A table cell keeps its own paragraph (structure boundary).
  const cell = screen.getByRole('textbox', { name: '编辑表格 t1 第 1 行第 1 列' });
  caretAtStart(cell);
  fireEvent.keyDown(cell, { key: 'Backspace' });
  // Body text never merges backwards across a table border.
  const afterTable = screen.getByRole('textbox', { name: '编辑第 2 段' });
  caretAtStart(afterTable);
  fireEvent.keyDown(afterTable, { key: 'Backspace' });
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('does not merge while an IME composition is active', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第一段', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '第二段', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="输入法.docx" onClose={() => {}} />);
  await enterWordEditing();
  const second = await screen.findByRole('textbox', { name: '编辑第 2 段' });
  caretAtStart(second);
  const composing = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true });
  Object.defineProperty(composing, 'isComposing', { value: true });
  fireEvent(second, composing);
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('shows an explicit mixed state for a cross-format selection and applies bold deterministically', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '重点结束',
            editable: true,
            format: {},
            runs: [
              { text: '重点', format: { bold: true } },
              { text: '结束', format: {} }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="混合格式.docx" onClose={() => {}} />);
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const spans = paragraph.querySelectorAll('span');
  const range = document.createRange();
  range.setStart(spans[0]!.firstChild!, 0);
  range.setEnd(spans[1]!.firstChild!, 2);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  const bold = screen.getByRole('button', { name: '段落加粗（混合）' });
  expect(bold.getAttribute('aria-pressed')).toBe('mixed');
  expect(bold.hasAttribute('data-mixed')).toBe(true);
  // Italic is uniform (all off) across the selection, so it must not claim a
  // mixed state — only fields that actually differ are flagged.
  expect(screen.getByRole('button', { name: '段落斜体' }).getAttribute('aria-pressed')).toBe(
    'false'
  );
  // A mixed toggle applies the format instead of toggling based on whatever
  // the first selected character happens to carry (here: already bold).
  fireEvent.click(bold);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setRunStyle', blockId: 'p1', start: 0, count: 4, bold: true }]
      }),
      expect.any(String)
    )
  );
  window.getSelection()!.removeAllRanges();
});

it('keeps a staged run format on its characters when the text before them changes', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '重点结束',
            editable: true,
            format: {},
            runs: [
              { text: '重点', format: {} },
              { text: '结束', format: {} }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="格式随文.docx" onClose={() => {}} />);
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const spans = paragraph.querySelectorAll('span');
  const range = document.createRange();
  range.setStart(spans[1]!.firstChild!, 0);
  range.setEnd(spans[1]!.firstChild!, 2);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  fireEvent.click(screen.getByRole('button', { name: '段落斜体' }));
  // Typing before the formatted selection shifts the characters; the staged
  // format must follow them instead of landing on whatever text later sits
  // at the old offsets.
  paragraph.textContent = '前重点结束';
  fireEvent.input(paragraph);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          { type: 'setTextBody', blockId: 'p1', text: '前重点结束' },
          { type: 'setRunStyle', blockId: 'p1', start: 3, count: 2, italic: true }
        ]
      }),
      expect.any(String)
    )
  );
  window.getSelection()!.removeAllRanges();
});

it('cancels a staged run format whose characters were replaced and says so', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '重点结束',
            editable: true,
            format: {},
            runs: [
              { text: '重点', format: {} },
              { text: '结束', format: {} }
            ]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="格式取消.docx" onClose={() => {}} />);
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const spans = paragraph.querySelectorAll('span');
  const range = document.createRange();
  range.setStart(spans[0]!.firstChild!, 0);
  range.setEnd(spans[0]!.firstChild!, 2);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  const italic = screen.getByRole('button', { name: '段落斜体' });
  fireEvent.click(italic);
  expect(italic.getAttribute('aria-pressed')).toBe('true');
  // Replacing the formatted characters invalidates the format: applying it at
  // the old offsets would format characters the user never selected.
  paragraph.textContent = '全新内容';
  fireEvent.input(paragraph);
  expect(italic.getAttribute('aria-pressed')).toBe('false');
  expect(document.querySelector('.office-word-structure-notice')?.textContent).toContain(
    '原选区格式已取消'
  );
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'setTextBody', blockId: 'p1', text: '全新内容' }]
      }),
      expect.any(String)
    )
  );
  window.getSelection()!.removeAllRanges();
});

it('renders committed hyperlinks as reading-mode anchors and refuses unsafe schemes', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '甲示例站点乙坏链接丙',
            editable: false,
            links: [
              { start: 1, count: 4, url: 'https://example.com/docs' },
              { start: 6, count: 3, url: 'javascript:alert(1)' }
            ]
          }
        ]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="链接.docx" onClose={() => {}} />
  );
  const anchor = await screen.findByRole('link', { name: '示例站点' });
  expect(anchor.getAttribute('href')).toBe('https://example.com/docs');
  expect(anchor.getAttribute('target')).toBe('_blank');
  expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
  expect(anchor.className).toContain('office-word-link');
  // The engine never emits a javascript: target, but a stale payload must not
  // become clickable either: only engine-sanctioned schemes render as anchors.
  expect(screen.queryByRole('link', { name: '坏链接' })).toBeNull();
  const paragraph = rendered.container.querySelector('p[data-reading="true"]')!;
  expect(paragraph.textContent).toBe('甲示例站点乙坏链接丙');
  expect(paragraph.querySelectorAll('a')).toHaveLength(1);
});

it('links a selected range through the toolbar as an immediate transaction', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '访问示例站点即可', editable: true }]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="链接.docx" onClose={() => {}} />);
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const span = paragraph.querySelector('span')!;
  const range = document.createRange();
  range.setStart(span.firstChild!, 2);
  range.setEnd(span.firstChild!, 6);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  const insert = screen.getByRole('button', { name: '插入链接' });
  expect((insert as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByRole('textbox', { name: '链接地址' }), {
    target: { value: 'https://example.com/docs' }
  });
  fireEvent.click(insert);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'insertHyperlink',
            blockId: 'p1',
            start: 2,
            count: 4,
            url: 'https://example.com/docs'
          }
        ]
      }),
      expect.any(String)
    )
  );
  window.getSelection()!.removeAllRanges();
});

it('rejects non-http(s) link targets locally with a notice instead of sending', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '访问示例站点即可', editable: true }]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="链接.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  const paragraph = await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.focus(paragraph);
  const span = paragraph.querySelector('span')!;
  const range = document.createRange();
  range.setStart(span.firstChild!, 2);
  range.setEnd(span.firstChild!, 6);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  fireEvent.change(screen.getByRole('textbox', { name: '链接地址' }), {
    target: { value: 'javascript:alert(1)' }
  });
  fireEvent.click(screen.getByRole('button', { name: '插入链接' }));
  const toolbar = rendered.container.querySelector<HTMLElement>('.office-word-format-actions')!;
  expect(within(toolbar).getByRole('status').textContent).toContain(
    '链接需以 http(s):// 或 mailto: 开头且不超过 500 字'
  );
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
  window.getSelection()!.removeAllRanges();
});

it('replaces the format toolbar with per-link removal on a linked paragraph', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '访问示例站点即可',
            editable: false,
            links: [{ start: 2, count: 4, url: 'https://example.com/docs' }]
          }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="链接.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  // A linked paragraph is not plain-text editable, so text formatting gives
  // way to link-specific actions naming the committed link text.
  const remove = await screen.findByRole('button', { name: '移除链接「示例站点」' });
  expect(remove.getAttribute('title')).toBe('https://example.com/docs');
  expect(screen.queryByRole('button', { name: '段落加粗' })).toBeNull();
  fireEvent.click(remove);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [{ type: 'removeHyperlink', blockId: 'p1', start: 2 }]
      }),
      expect.any(String)
    )
  );
});

it('renders inline images as sized placeholders in reading and edit modes', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          {
            blockId: 'p1',
            type: 'paragraph',
            text: '',
            editable: false,
            images: [
              {
                name: 'Logo',
                widthEmu: 19050,
                heightEmu: 28575,
                media: 'word/media/image1.png'
              }
            ]
          }
        ]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="图片.docx" onClose={() => {}} />
  );
  await waitFor(() => expect(rendered.container.querySelector('.office-word-image')).toBeTruthy());
  const reading = rendered.container.querySelector<HTMLElement>('p[data-reading="true"]')!;
  const placeholder = rendered.container.querySelector<HTMLElement>('.office-word-image')!;
  // Reading mode: the placeholder sits in the committed paragraph, sized by
  // the drawing extent (EMU → pt) and named after the docPr entry.
  expect(reading.contains(placeholder)).toBe(true);
  expect(placeholder.getAttribute('data-image-name')).toBe('Logo');
  expect(placeholder.style.width).toBe('1.5pt');
  expect(placeholder.style.height).toBe('2.25pt');
  expect(placeholder.getAttribute('title')).toContain('Logo');
  expect(placeholder.getAttribute('title')).toContain('1.5pt × 2.3pt');
  // Edit mode shows the same committed extent next to the disabled textbox.
  await enterWordEditing();
  const line = rendered.container.querySelector<HTMLElement>('.office-word-list-line')!;
  const editPlaceholder = line.querySelector<HTMLElement>('.office-word-image')!;
  expect(editPlaceholder.getAttribute('data-image-name')).toBe('Logo');
  expect(editPlaceholder.style.width).toBe('1.5pt');
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
});

it('inserts an uploaded image through the toolbar as an immediate transaction', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '正文', editable: true }]
      }
    }
  };
  vi.mocked(uploadAgentAttachment).mockResolvedValue({
    id: 'att-77',
    name: '示例"图".png',
    mediaType: 'image/png',
    sizeBytes: 3,
    contentDigest: 'd',
    extractedCharacters: 0,
    truncated: false,
    status: 'ready',
    createdAt: '2026-10-14T00:00:00Z'
  });
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="图片.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  const insert = screen.getByRole('button', { name: '插入图片' });
  expect((insert as HTMLButtonElement).disabled).toBe(false);
  const picker = rendered.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(picker.getAttribute('accept')).toBe('image/png,image/jpeg');
  fireEvent.change(picker, {
    target: {
      files: [new File([new Uint8Array([1, 2, 3])], '示例"图".png', { type: 'image/png' })]
    }
  });
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'insertImage',
            assetId: 'att-77',
            // Quotes are swapped for the engine's name rules before sending.
            name: '示例″图″.png',
            afterBlockId: 'p1'
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('refuses non-PNG/JPEG files locally with a notice instead of uploading', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '正文', editable: true }]
      }
    }
  };
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="图片.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  const picker = rendered.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(picker, {
    target: { files: [new File([new Uint8Array([1])], '图.gif', { type: 'image/gif' })] }
  });
  const toolbar = rendered.container.querySelector<HTMLElement>('.office-word-format-actions')!;
  await within(toolbar).findByText('仅支持 PNG 或 JPEG 图片');
  expect(vi.mocked(uploadAgentAttachment)).not.toHaveBeenCalled();
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
});

it('surfaces an upload failure as a notice without leaving the document dirty', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: '正文', editable: true }]
      }
    }
  };
  vi.mocked(uploadAgentAttachment).mockRejectedValue(new Error('too large'));
  const rendered = render(
    <OfficeDocumentEditor documentId="word" name="图片.docx" onClose={() => {}} />
  );
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 1 段' }));
  const picker = rendered.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(picker, {
    target: { files: [new File([new Uint8Array([1])], '图.png', { type: 'image/png' })] }
  });
  const toolbar = rendered.container.querySelector<HTMLElement>('.office-word-format-actions')!;
  await within(toolbar).findByText('图片上传或插入失败，请重试');
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
  // The picker is reset so the same file can be retried.
  expect(picker.value).toBe('');
});

it('walks find occurrences one by one with wraparound and paragraph focus', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '甲乙甲丙', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '乙甲', editable: true },
          { blockId: 'p3', type: 'paragraph', text: '甲甲', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="查找.docx" onClose={() => {}} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找内容' }), {
    target: { value: '甲' }
  });
  // Five occurrences across three paragraphs: p1×2, p2×1, p3×2.
  const position = () =>
    within(screen.getByRole('search', { name: '查找替换文档文字' })).getByText(/第 \d+ \/ 5 处/);
  expect(position().textContent).toBe('第 1 / 5 处');
  const next = screen.getByRole('button', { name: '下一处匹配' });
  fireEvent.click(next);
  fireEvent.click(next);
  expect(position().textContent).toBe('第 3 / 5 处');
  // Occurrence 3 lives in p2: stepping onto it focuses that paragraph.
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe('编辑第 2 段')
  );
  fireEvent.click(screen.getByRole('button', { name: '上一处匹配' }));
  expect(position().textContent).toBe('第 2 / 5 处');
  // Wraparound: four more steps from position 2 land back on position 1.
  fireEvent.click(next);
  fireEvent.click(next);
  fireEvent.click(next);
  fireEvent.click(next);
  expect(position().textContent).toBe('第 1 / 5 处');
});

it('scopes replacement to the active paragraph with an explicit label and command', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '甲乙甲', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '乙甲', editable: true },
          { blockId: 'p3', type: 'paragraph', text: '甲', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="查找.docx" onClose={() => {}} />);
  await enterWordEditing();
  fireEvent.focus(await screen.findByRole('textbox', { name: '编辑第 2 段' }));
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找内容' }), {
    target: { value: '甲' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '替换内容' }), {
    target: { value: '乙' }
  });
  const panel = screen.getByRole('search', { name: '查找替换文档文字' });
  // The whole-document button names its scope and the full count (4).
  expect(within(panel).getByRole('button', { name: /全部替换（全文） · 4/ })).toBeTruthy();
  await selectOption(within(panel).getByRole('combobox', { name: '替换范围' }), '选中段落');
  // Scoping to the focused p2 shows only its single occurrence.
  const scoped = within(panel).getByRole('button', { name: /替换选中段落 · 1/ });
  expect((scoped as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(scoped);
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'replaceAllText',
            find: '甲',
            replacement: '乙',
            expectedMatches: 1,
            blockIds: ['p2']
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('replaces across the whole document with the scope named on the button', async () => {
  view = {
    ...view,
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '甲乙', editable: true },
          { blockId: 'p2', type: 'paragraph', text: '甲甲', editable: true }
        ]
      }
    }
  };
  render(<OfficeDocumentEditor documentId="word" name="查找.docx" onClose={() => {}} />);
  await enterWordEditing();
  await screen.findByRole('textbox', { name: '编辑第 1 段' });
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找内容' }), {
    target: { value: '甲' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '替换内容' }), {
    target: { value: '丙' }
  });
  const panel = screen.getByRole('search', { name: '查找替换文档文字' });
  fireEvent.click(within(panel).getByRole('button', { name: /全部替换（全文） · 3/ }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        commands: [
          {
            type: 'replaceAllText',
            find: '甲',
            replacement: '丙',
            expectedMatches: 3
          }
        ]
      }),
      expect.any(String)
    )
  );
});

it('exports a Word document as a laid-out PDF from the title row (FLOW-AT-10)', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'export')
      return {
        ...view,
        attachmentId: 'office-export-pdf-1',
        name: '发布说明.pdf'
      };
    return view;
  });
  render(<OfficeDocumentEditor documentId="word" name="发布说明.docx" onClose={() => {}} />);
  await screen.findByRole('button', { name: '下载 发布说明.docx' });
  // The PDF affordance exists only for Word documents; the button opens the
  // D-05 options dialog and an empty dialog exports everything (option-free).
  fireEvent.click(screen.getByRole('button', { name: '下载 PDF' }));
  fireEvent.click(await screen.findByRole('button', { name: '导出 PDF' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'export',
      expect.objectContaining({ documentId: 'word', targetFormat: 'pdf' }),
      expect.any(String)
    )
  );
  // The published PDF copy downloads under its own name.
  await waitFor(() =>
    expect(vi.mocked(downloadOfficeAttachment)).toHaveBeenCalledWith(
      'office-export-pdf-1',
      '发布说明.pdf'
    )
  );
});
