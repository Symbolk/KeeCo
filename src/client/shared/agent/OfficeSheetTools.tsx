import { Button as TextButton } from '@keeco/components/basic';
import { ArrowDownAZ, ArrowUpAZ, Filter, Merge, Sigma, Snowflake, WrapText } from 'lucide-react';
import { useState } from 'react';
import type { OfficeCommand, XlsxSheet } from '../api/office';
import { sheetColumnName, sheetRange, sheetReferenceRange } from './officeSheetEditing';
import type { OfficeSession } from './useOfficeSession';

export function OfficeSheetTools({
  session,
  sheet,
  activeCell,
  ribbon = '开始',
  range,
  onRange,
  onFormula
}: {
  session: OfficeSession;
  sheet: XlsxSheet;
  activeCell: string;
  ribbon?: string;
  range: string;
  onRange: (range: string) => void;
  onFormula: (cell: string, formula: string) => void;
}) {
  const [notice, setNotice] = useState('');
  const selected = sheetRange(range);
  const reference = sheetReferenceRange(range);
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
  const execute = (command: OfficeCommand) => {
    if (!selected) {
      setNotice('请输入连续区域，例如 A1:D20，最多 5000 格。');
      return;
    }
    setNotice('');
    void session.run('transact', {
      commands: [{ ...command, sheetId: sheet.sheetId, range: selected.address }]
    });
  };
  return (
    <>
      <div
        className="office-edit-toolbar office-sheet-data-tools office-ribbon-panel"
        aria-label="表格区域与数据工具"
      >
        <label>
          选区{' '}
          <input
            aria-label="选择单元格区域"
            value={range}
            onChange={(event) => onRange(event.target.value)}
            onBlur={() => {
              if (reference) onRange(reference.address);
            }}
          />
        </label>
        {reference && !selected ? <small>大范围可引用；单次区域编辑最多 5000 格</small> : null}
        <span className="office-ribbon-group" hidden={ribbon !== '开始'}>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || !selected}
            onClick={() => execute({ type: 'mergeCells' })}
            type="text"
          >
            <Merge size={14} />
            合并
          </TextButton>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || !selected}
            onClick={() => execute({ type: 'unmergeCells' })}
            type="text"
          >
            取消合并
          </TextButton>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            aria-label="区域自动换行"
            disabled={locked || !selected || !commands.includes('setRangeStyle')}
            title="当前 Office 引擎暂不支持区域样式"
            onClick={() => execute({ type: 'setRangeStyle', style: { wrapText: true } })}
            type="text"
          >
            <WrapText size={14} />
          </TextButton>
        </span>
        <span className="office-ribbon-group" hidden={ribbon !== '数据'}>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked}
            onClick={() =>
              void session.run('transact', {
                commands: [
                  {
                    type: 'freezePanes',
                    sheetId: sheet.sheetId,
                    frozenRows: sheet.frozenRows ? 0 : 1,
                    frozenColumns: 0
                  }
                ]
              })
            }
            type="text"
          >
            <Snowflake size={14} />
            {sheet.frozenRows ? '取消冻结' : '冻结首行'}
          </TextButton>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || !selected || !commands.includes('sortRange')}
            onClick={() => execute({ type: 'setAutoFilter', enabled: true })}
            type="text"
          >
            <Filter size={14} />
            启用筛选
          </TextButton>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            aria-label="按选区首列升序排序"
            title="保留首行表头，按选区首列排序"
            disabled={locked || !selected || !commands.includes('sortRange')}
            onClick={() =>
              execute({ type: 'sortRange', sortColumn: 1, header: true, descending: false })
            }
            type="text"
          >
            <ArrowDownAZ size={14} />
          </TextButton>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            aria-label="按选区首列降序排序"
            disabled={locked || !selected}
            onClick={() =>
              execute({ type: 'sortRange', sortColumn: 1, header: true, descending: true })
            }
            type="text"
          >
            <ArrowUpAZ size={14} />
          </TextButton>
        </span>
        <span className="office-ribbon-group" hidden={ribbon !== '公式'}>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || !selected}
            onClick={() => {
              if (!selected) return;
              const target =
                selected.bottom < 1048576
                  ? `${sheetColumnName(selected.left)}${selected.bottom + 1}`
                  : activeCell;
              onFormula(target, `=SUM(${selected.address})`);
            }}
            type="text"
          >
            <Sigma size={14} />
            求和
          </TextButton>
        </span>
        <details hidden={ribbon !== '开始'}>
          <summary>行列尺寸</summary>
          <div className="office-sheet-dimensions">
            <label>
              列宽（字符）
              <input
                type="number"
                aria-label="所选列宽"
                min={1}
                max={255}
                key={`width:${sheet.sheetId}:${selected?.left}:${sheet.columnWidths?.[selected ? sheetColumnName(selected.left) : 'A']}`}
                defaultValue={
                  sheet.columnWidths?.[selected ? sheetColumnName(selected.left) : 'A'] ?? 8.54
                }
                onBlur={(event) => {
                  const width = Number(event.target.value);
                  if (selected && width >= 1 && width <= 255 && !locked)
                    void session.run('transact', {
                      commands: [
                        {
                          type: 'setColumnWidth',
                          sheetId: sheet.sheetId,
                          column: sheetColumnName(selected.left),
                          width
                        }
                      ]
                    });
                }}
              />
            </label>
            <label>
              行高（磅）
              <input
                type="number"
                aria-label="所选行高"
                min={1}
                max={409}
                key={`height:${sheet.sheetId}:${selected?.top}:${sheet.rowHeights?.[selected?.top ?? 1]}`}
                defaultValue={sheet.rowHeights?.[selected?.top ?? 1] ?? 16.8}
                onBlur={(event) => {
                  const height = Number(event.target.value);
                  if (selected && height >= 1 && height <= 409 && !locked)
                    void session.run('transact', {
                      commands: [
                        { type: 'setRowHeight', sheetId: sheet.sheetId, row: selected.top, height }
                      ]
                    });
                }}
              />
            </label>
          </div>
        </details>
      </div>
      {notice ? (
        <p className="office-grid-status" role="alert">
          {notice}
        </p>
      ) : null}
    </>
  );
}
