import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeOffice, type OfficeDocument } from '../api/office';
import { OfficeSnapshotPane } from './OfficeSnapshotPane';

vi.mock('../api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/office')>()),
  invokeOffice: vi.fn()
}));
afterEach(cleanup);

function revision(overrides: Partial<OfficeDocument> = {}): OfficeDocument {
  return {
    documentId: 'report',
    version: 2,
    digest: 'cd'.repeat(32),
    format: 'docx',
    name: '报告.docx',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: '第二版的第一段' },
          { blockId: 't1', type: 'table', rows: 2, columns: 3 }
        ]
      }
    },
    ...overrides
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invokeOffice).mockImplementation(async () => revision());
});

it('renders the pinned revision read-only with explicit labels and no editing entry', async () => {
  render(
    <OfficeSnapshotPane
      documentId="report"
      version={2}
      digest={'cd'.repeat(32)}
      name="报告.docx"
      format="docx"
    />
  );
  const pane = await screen.findByRole('region', { name: '只读快照：报告.docx v2' });
  expect(within(pane).getByText('只读快照 · v2')).toBeTruthy();
  expect(within(pane).getByText('第二版的第一段')).toBeTruthy();
  expect(within(pane).getByText('表格 · 2 行 3 列')).toBeTruthy();
  expect(within(pane).getByText(/恢复历史版本需要在版本对比里另行确认/)).toBeTruthy();
  // A snapshot pane offers no save, edit, download or adopt affordances.
  expect(within(pane).queryByRole('button')).toBeNull();
  expect(vi.mocked(invokeOffice).mock.calls).toEqual([
    ['inspect', { documentId: 'report', targetVersion: 2 }]
  ]);
});

it('rejects a response that is not exactly the pinned revision and never falls back to current', async () => {
  vi.mocked(invokeOffice).mockImplementation(async () =>
    revision({ version: 7, digest: 'ef'.repeat(32) })
  );
  render(
    <OfficeSnapshotPane
      documentId="report"
      version={2}
      digest={'cd'.repeat(32)}
      name="报告.docx"
      format="docx"
    />
  );
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('此快照无法核对');
  expect(screen.queryByText('第二版的第一段')).toBeNull();
  // Recovery is a fresh read of the same pinned revision, never a mutation.
  vi.mocked(invokeOffice).mockImplementation(async () => revision());
  fireEvent.click(screen.getByRole('button', { name: '重试读取快照' }));
  expect(await screen.findByText('第二版的第一段')).toBeTruthy();
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

it('shows sheet cells with their formulas for spreadsheet snapshots', async () => {
  vi.mocked(invokeOffice).mockImplementation(async () =>
    revision({
      format: 'xlsx',
      result: {
        inspect: {
          kind: 'xlsx',
          sheets: [
            {
              sheetId: 's1',
              name: '数据',
              rowCount: 2,
              cells: [
                { cell: 'A1', value: '12' },
                { cell: 'B1', value: '24', formula: 'A1*2', calculation: 'calculated' }
              ]
            }
          ]
        }
      }
    })
  );
  render(
    <OfficeSnapshotPane
      documentId="report"
      version={2}
      digest={'cd'.repeat(32)}
      name="表.xlsx"
      format="xlsx"
    />
  );
  const pane = await screen.findByRole('region', { name: '只读快照：表.xlsx v2' });
  expect(within(pane).getByText('数据')).toBeTruthy();
  expect(within(pane).getByText('A1*2')).toBeTruthy();
});
