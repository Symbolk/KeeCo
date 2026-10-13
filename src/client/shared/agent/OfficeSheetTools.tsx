import { Button as TextButton } from '@keeco/components/basic';
import { ArrowDownAZ, ArrowUpAZ, Merge, Sigma, WrapText } from 'lucide-react';
import type { OfficeCommand, XlsxSheet } from '../api/office';
import { sheetColumnName, sheetRange } from './officeSheetEditing';
import type { OfficeSession } from './useOfficeSession';

/** Range commands belong to an actual multi-cell selection, not a permanent ribbon. */
export function OfficeSheetTools({
  session,
  sheet,
  activeCell,
  range,
  onFormula
}: {
  session: OfficeSession;
  sheet: XlsxSheet;
  activeCell: string;
  range: string;
  onRange: (range: string) => void;
  onFormula: (cell: string, formula: string) => void;
}) {
  const selected = sheetRange(range);
  const commands =
    session.capabilities?.formatCapabilities?.find((item) => item.format === 'xlsx')?.commands ??
    [];
  const locked = Boolean(
    session.busy ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh ||
    sheet.editable === false
  );
  if (locked || !selected || (selected.top === selected.bottom && selected.left === selected.right))
    return null;
  const execute = (command: OfficeCommand) =>
    void session.run('transact', {
      commands: [{ ...command, sheetId: sheet.sheetId, range: selected.address }]
    });
  const actions = [
    {
      command: 'mergeCells',
      label: '合并',
      icon: Merge,
      run: () => execute({ type: 'mergeCells' })
    },
    {
      command: 'unmergeCells',
      label: '取消合并',
      icon: Merge,
      run: () => execute({ type: 'unmergeCells' })
    },
    {
      command: 'setRangeStyle',
      label: '区域自动换行',
      icon: WrapText,
      run: () => execute({ type: 'setRangeStyle', style: { wrapText: true } })
    },
    {
      command: 'sortRange',
      label: '按选区首列升序排序',
      icon: ArrowDownAZ,
      run: () => execute({ type: 'sortRange', sortColumn: 1, header: true, descending: false })
    },
    {
      command: 'sortRange',
      label: '按选区首列降序排序',
      icon: ArrowUpAZ,
      run: () => execute({ type: 'sortRange', sortColumn: 1, header: true, descending: true })
    },
    {
      command: 'setCellFormula',
      label: '求和',
      icon: Sigma,
      run: () =>
        onFormula(
          selected.bottom < 1048576
            ? `${sheetColumnName(selected.left)}${selected.bottom + 1}`
            : activeCell,
          `=SUM(${selected.address})`
        )
    }
  ].filter((action) => commands.includes(action.command));
  if (!actions.length) return null;
  return (
    <div
      className="office-context-actions office-sheet-range-actions office-hover-actions"
      role="toolbar"
      aria-label="选区编辑"
    >
      {actions.map(({ label, icon: Icon, run }) => (
        <TextButton key={label} type="text" aria-label={label} title={label} onClick={run}>
          <Icon size={14} />
        </TextButton>
      ))}
    </div>
  );
}
