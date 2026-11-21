import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficeInspectResult } from '@keeco/shared/api/types/office';
import {
  OfficeInlineProposalReview,
  sheetProposalPartialIndexes,
  wordProposalPartialIndexes
} from './OfficeInlineProposalReview';

afterEach(cleanup);

const before: OfficeInspectResult = {
  blocks: [
    { blockId: 'first', type: 'paragraph', text: '旧标题' },
    { blockId: 'second', type: 'paragraph', text: '旧结论' }
  ]
};
const after: OfficeInspectResult = {
  blocks: [
    { blockId: 'first', type: 'paragraph', text: '新标题' },
    { blockId: 'second', type: 'paragraph', text: '新结论' }
  ]
};

it('reviews the selected paragraph in place and makes whole-proposal scope explicit', async () => {
  const onConfirm = vi.fn();
  const onReject = vi.fn();
  render(
    <OfficeInlineProposalReview
      changeKey="word:first"
      label="此段落"
      proposal={{
        proposalId: 'proposal-1',
        before,
        after,
        changeCount: 2,
        decisionDisabled: false,
        onConfirm,
        onReject
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看此段落的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '此段落的 AI 修改' });
  const localDiff = panel.querySelector(':scope > .office-proposal-diff');
  expect(localDiff).toBeTruthy();
  expect(within(localDiff as HTMLElement).getByText('旧标题')).toBeTruthy();
  expect(within(localDiff as HTMLElement).getByText('新标题')).toBeTruthy();
  expect(within(localDiff as HTMLElement).queryByText('旧结论')).toBeNull();
  expect(within(panel).getByText('查看提案全部 2 处变化')).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button', { name: /采纳整份提案/ }));
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(onReject).not.toHaveBeenCalled();
});

it('prevents committing a proposal while local edits are unsaved', async () => {
  const onConfirm = vi.fn();
  const onReject = vi.fn();
  render(
    <OfficeInlineProposalReview
      changeKey="word:first"
      label="此段落"
      proposal={{
        proposalId: 'proposal-1',
        before,
        after,
        changeCount: 1,
        decisionDisabled: true,
        onConfirm,
        onReject
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看此段落的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '此段落的 AI 修改' });
  expect(
    within(panel)
      .getByRole('button', { name: /采纳整份提案/ })
      .hasAttribute('disabled')
  ).toBe(true);
  expect(
    within(panel)
      .getByRole('button', { name: /不采用整份提案/ })
      .hasAttribute('disabled')
  ).toBe(true);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onReject).not.toHaveBeenCalled();
});

it('accepts every command for one Word paragraph while leaving other paragraphs pending', async () => {
  const onConfirm = vi.fn();
  const onConfirmChange = vi.fn();
  const candidate: OfficeInspectResult = {
    ...after,
    kind: 'docx',
    commands: [
      { type: 'setTextBody', blockId: 'first', text: '新标题' },
      { type: 'setParagraphStyle', blockId: 'first', bold: true },
      { type: 'setTextBody', blockId: 'second', text: '新结论' }
    ]
  };
  render(
    <OfficeInlineProposalReview
      changeKey="word:first"
      label="此段落"
      proposal={{
        proposalId: 'proposal-word',
        before,
        after: candidate,
        changeCount: 2,
        decisionDisabled: false,
        onConfirm,
        onConfirmChange,
        onReject: vi.fn()
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看此段落的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '此段落的 AI 修改' });
  fireEvent.click(within(panel).getByRole('button', { name: '仅采纳此段落' }));
  expect(onConfirmChange).toHaveBeenCalledWith([0, 1]);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(
    wordProposalPartialIndexes(
      {
        ...candidate,
        commands: [...candidate.commands!, { type: 'insertParagraph', text: 'new' }]
      },
      'word:first'
    )
  ).toBeUndefined();
});

it('shows a dependent formula and its changed precedent as one review action', async () => {
  const onConfirmChange = vi.fn();
  const after: OfficeInspectResult = {
    kind: 'xlsx',
    sheets: [
      {
        sheetId: 's1',
        name: '预算',
        rowCount: 1,
        cells: [
          { cell: 'A1', value: '10' },
          { cell: 'B1', value: '20', formula: 'A1*2' },
          { cell: 'C1', value: '备注' }
        ]
      }
    ],
    commands: [
      { type: 'setTableCell', sheetId: 's1', cell: 'A1', number: 10 },
      { type: 'setCellFormula', sheetId: 's1', cell: 'B1', formula: 'A1*2' },
      { type: 'setTableCell', sheetId: 's1', cell: 'C1', value: '备注' }
    ],
    partialCommandGroups: {
      'cell:s1:A1': [0, 1],
      'cell:s1:B1': [0, 1],
      'cell:s1:C1': [2]
    }
  };
  expect(sheetProposalPartialIndexes(after, 'cell:s1:B1')).toEqual([0, 1]);
  render(
    <OfficeInlineProposalReview
      changeKey="cell:s1:B1"
      label="预算 B1 单元格"
      compact
      proposal={{
        proposalId: 'proposal-formula',
        after,
        changeCount: 3,
        decisionDisabled: false,
        onConfirm: vi.fn(),
        onConfirmChange,
        onReject: vi.fn()
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看预算 B1 单元格的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '预算 B1 单元格的 AI 修改' });
  expect(within(panel).getByText('此操作还将采纳预算 A1。')).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button', { name: '采纳此单元格及关联修改' }));
  expect(onConfirmChange).toHaveBeenCalledWith([0, 1]);
});

it('offers cell-level confirmation only for independent Excel value commands', async () => {
  const onConfirmChange = vi.fn();
  const sheetBefore: OfficeInspectResult = {
    kind: 'xlsx',
    sheets: [
      {
        sheetId: 's1',
        name: '预算',
        rowCount: 1,
        cells: [
          { cell: 'A1', value: '旧收入' },
          { cell: 'B1', value: '旧成本' }
        ]
      }
    ]
  };
  const sheetAfter: OfficeInspectResult = {
    kind: 'xlsx',
    sheets: [
      {
        sheetId: 's1',
        name: '预算',
        rowCount: 1,
        cells: [
          { cell: 'A1', value: '新收入' },
          { cell: 'B1', value: '新成本' }
        ]
      }
    ],
    commands: [
      { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '新收入' },
      { type: 'setTableCell', sheetId: 's1', cell: 'B1', value: '新成本' }
    ]
  };
  render(
    <OfficeInlineProposalReview
      changeKey="cell:s1:A1"
      label="预算 A1 单元格"
      compact
      proposal={{
        proposalId: 'proposal-sheet',
        before: sheetBefore,
        after: sheetAfter,
        changeCount: 2,
        decisionDisabled: false,
        onConfirm: vi.fn(),
        onConfirmChange,
        onReject: vi.fn()
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看预算 A1 单元格的 AI 修改' }));
  const panel = await screen.findByRole('region', { name: '预算 A1 单元格的 AI 修改' });
  fireEvent.click(within(panel).getByRole('button', { name: '仅采纳此单元格' }));
  expect(onConfirmChange).toHaveBeenCalledWith([0]);
  expect(
    sheetProposalPartialIndexes(
      {
        ...sheetAfter,
        commands: [
          sheetAfter.commands![0],
          { type: 'setCellFormula', sheetId: 's1', cell: 'B1', formula: 'A1*2' }
        ]
      },
      'cell:s1:A1'
    )
  ).toBeUndefined();
});
