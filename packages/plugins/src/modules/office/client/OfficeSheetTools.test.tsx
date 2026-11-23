import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeSheetTools } from './OfficeSheetTools';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);

function renderTools(clearFormatAction?: React.ReactNode) {
  return render(
    <OfficeSheetTools
      session={{ capabilities: {} } as unknown as OfficeSession}
      sheet={{ sheetId: 's1', name: '数据', rowCount: 1, cells: [] }}
      activeCell="A1"
      range="A1:A1"
      onRange={vi.fn()}
      onFormula={vi.fn()}
      clearFormatAction={clearFormatAction}
    />
  );
}

it('renders a supplied clear-format control instead of the pending placeholder', () => {
  const onClick = vi.fn();
  renderTools(
    <button type="button" aria-label="清除格式" onClick={onClick}>
      清除格式
    </button>
  );
  const clear = screen.getByRole('button', { name: '清除格式' });
  expect(clear.closest('.office-pending-command')).toBeNull();
  fireEvent.click(clear);
  expect(onClick).toHaveBeenCalled();
});

it('falls back to the pending placeholder when no clear-format control is supplied', () => {
  renderTools();
  const clear = screen.getByRole('button', { name: '清除格式' });
  expect((clear as HTMLButtonElement).disabled).toBe(true);
  expect(clear.closest('.office-pending-command')).not.toBeNull();
});

it('merges and centres the selected range through mergeCells plus a centre range style', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ target, contentRect: { width: 1400, height: 600 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        );
      }
      disconnect() {}
      unobserve() {}
    }
  );
  const run = vi.fn();
  render(
    <OfficeSheetTools
      session={
        {
          capabilities: {
            formatCapabilities: [
              { format: 'xlsx', commands: ['mergeCells', 'unmergeCells', 'setRangeStyle'] }
            ]
          },
          run
        } as unknown as OfficeSession
      }
      sheet={{ sheetId: 's1', name: '数据', rowCount: 4, cells: [] }}
      activeCell="A1"
      range="A1:C3"
      onRange={vi.fn()}
      onFormula={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '合并更多选项' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '合并并居中' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith('transact', {
    commands: [
      { type: 'mergeCells', sheetId: 's1', range: 'A1:C3' },
      {
        type: 'setRangeStyle',
        sheetId: 's1',
        range: 'A1:C3',
        style: { align: 'center', vertical: 'center' }
      }
    ]
  });
  vi.unstubAllGlobals();
});
