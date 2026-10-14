import { Button as TextButton } from '@keeco/components/basic';
import { ArrowDownAZ, ArrowUpAZ, ListFilter, Merge, Sigma, WrapText } from 'lucide-react';
import { useState } from 'react';
import type { OfficeCommand, XlsxSheet } from '../api/office';
import { sheetCellPosition } from './officeSheetWindow';
import { sheetColumnName, sheetRange } from './officeSheetEditing';
import type { OfficeSession } from './useOfficeSession';

/** Distinct values of the key column below the header, in first-seen order. */
function columnValues(sheet: XlsxSheet, column: number, top: number, bottom: number): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const cell of sheet.cells ?? []) {
    if (cell.value === '') continue;
    const position = sheetCellPosition(cell.cell);
    if (!position || position.column !== column || position.row <= top || position.row > bottom)
      continue;
    if (!seen.has(cell.value)) {
      seen.add(cell.value);
      values.push(cell.value);
    }
  }
  return values;
}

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
  const [filtering, setFiltering] = useState(false);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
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
  // A live filter owns its range: the panel keeps operating on the range the
  // engine recorded, so a different selection never fights the existing ref.
  const active = sheet.filter ?? null;
  const target = active ? (sheetRange(active.range) ?? selected) : selected;
  const keyColumn = active ? active.column : selected.left;
  const runCommands = (command: OfficeCommand, targetRange: string) =>
    void session.run('transact', {
      commands: [{ ...command, sheetId: sheet.sheetId, range: targetRange }]
    });
  const values = active ? active.values : columnValues(sheet, keyColumn, target.top, target.bottom);
  const isChecked = (value: string): boolean =>
    value in checked ? Boolean(checked[value]) : values.includes(value);
  const panel = filtering ? (
    <div className="office-filter-panel" role="dialog" aria-label="值筛选">
      <p>
        {active
          ? `当前筛选 ${active.range} · ${sheetColumnName(keyColumn)} 列`
          : `按 ${sheetColumnName(keyColumn)} 列筛选 ${target.address}`}
      </p>
      {values.length === 0 ? (
        <p>此列暂无可筛选的值</p>
      ) : (
        <ul>
          {values.map((value) => (
            <li key={value}>
              <label>
                <input
                  type="checkbox"
                  aria-label={`保留 ${value}`}
                  checked={isChecked(value)}
                  onChange={(event) => setChecked({ ...checked, [value]: event.target.checked })}
                />{' '}
                {value}
              </label>
            </li>
          ))}
        </ul>
      )}
      <p>未勾选的值与空白行将被隐藏；数据不会被改写</p>
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        disabled={values.length === 0 || values.every((value) => !isChecked(value))}
        onClick={() => {
          const keep = values.filter((value) => isChecked(value));
          // Keeping every value is the same as no filter — clearing keeps the
          // sheet state and the engine criteria equivalent.
          runCommands(
            {
              type: 'filterRange',
              column: keyColumn - target.left + 1,
              values: keep.length === values.length ? null : keep
            },
            target.address
          );
          setFiltering(false);
          setChecked({});
        }}
        type="text"
      >
        应用筛选
      </TextButton>
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        onClick={() => {
          setFiltering(false);
          setChecked({});
        }}
        type="text"
      >
        取消
      </TextButton>
    </div>
  ) : null;
  const actions = [
    {
      command: 'mergeCells',
      label: '合并',
      icon: Merge,
      run: () => runCommands({ type: 'mergeCells' }, selected.address)
    },
    {
      command: 'unmergeCells',
      label: '取消合并',
      icon: Merge,
      run: () => runCommands({ type: 'unmergeCells' }, selected.address)
    },
    {
      command: 'setRangeStyle',
      label: '区域自动换行',
      icon: WrapText,
      run: () => runCommands({ type: 'setRangeStyle', style: { wrapText: true } }, selected.address)
    },
    {
      command: 'sortRange',
      label: '按选区首列升序排序',
      icon: ArrowDownAZ,
      run: () =>
        runCommands(
          { type: 'sortRange', sortColumn: 1, header: true, descending: false },
          selected.address
        )
    },
    {
      command: 'sortRange',
      label: '按选区首列降序排序',
      icon: ArrowUpAZ,
      run: () =>
        runCommands(
          { type: 'sortRange', sortColumn: 1, header: true, descending: true },
          selected.address
        )
    },
    {
      command: 'filterRange',
      label: active ? `筛选生效中（${sheetColumnName(keyColumn)} 列）` : '按选区首列筛选',
      icon: ListFilter,
      run: () => setFiltering((value) => !value)
    },
    ...(active
      ? [
          {
            command: 'filterRange',
            label: '清除筛选',
            icon: ListFilter,
            run: () => runCommands({ type: 'filterRange', values: null }, active.range)
          }
        ]
      : []),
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
      {panel}
    </div>
  );
}
