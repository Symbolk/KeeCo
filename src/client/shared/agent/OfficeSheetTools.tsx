import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button as TextButton, Dropdown } from '@keeco/components/basic';
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Merge,
  Sigma,
  UnfoldHorizontal,
  Menu,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  Plus,
  PaintRoller,
  Eraser,
  Filter,
  MoreHorizontal,
  Search,
  Snowflake,
  ListFilter,
  Printer
} from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import type { OfficeCommand, XlsxSheet } from '../api/office';
import { sheetColumnName, sheetRange } from './officeSheetEditing';
import type { OfficeSession } from './useOfficeSession';
import { OfficeSuiteToolbar } from './OfficeSuiteToolbar';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';
import { OfficeViewActive } from './officeViewState';
import { OfficeSheetExtendedTools } from './OfficeSheetExtendedTools';
import { OfficeSheetMenuButton } from './OfficeSheetMenuButton';
import {
  officeSheetInsertItems,
  officeSheetMenuLayout,
  officeSheetFormulaItems,
  officeSheetViewItems,
  officeSheetFreezeItems,
  officeSheetQuickDataItems,
  officeSheetCommonFunctionItems
} from './officeSheetMenus';

/** Keep command positions stable; selection and engine capabilities control availability. */
export function OfficeSheetTools({
  session,
  sheet,
  activeCell,
  range,
  onFormula,
  formatActions,
  alignmentAction,
  wrapAction,
  numberFormatAction
}: {
  formatActions?: ReactNode;
  alignmentAction?: ReactNode;
  wrapAction?: ReactNode;
  numberFormatAction?: ReactNode;
  session: OfficeSession;
  sheet: XlsxSheet;
  activeCell: string;
  range: string;
  onRange: (range: string) => void;
  onFormula: (cell: string, formula: string) => void;
}) {
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const active = useContext(OfficeViewActive);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarWidth, setToolbarWidth] = useState(0);
  useLayoutEffect(() => {
    const element = toolbarRef.current;
    if (!element || !active || toolbarHidden) return;
    setToolbarWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setToolbarWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, toolbarHidden]);
  const showExtended = toolbarWidth >= 1180;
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
  const multiple = Boolean(
    selected && (selected.top !== selected.bottom || selected.left !== selected.right)
  );
  const execute = (command: OfficeCommand) => {
    if (!selected || locked || !multiple) return;
    void session.run('transact', {
      commands: [{ ...command, sheetId: sheet.sheetId, range: selected.address }]
    });
  };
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
      icon: UnfoldHorizontal,
      run: () => execute({ type: 'unmergeCells' })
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
      run: () => {
        if (!selected) return;
        onFormula(
          selected.bottom < 1048576
            ? `${sheetColumnName(selected.left)}${selected.bottom + 1}`
            : activeCell,
          `=SUM(${selected.address})`
        );
      }
    }
  ];
  const commandButton = ({ command, label, icon: Icon, run }: (typeof actions)[number]) => (
    <TextButton
      key={label}
      type="text"
      size="small"
      aria-label={label}
      title={
        !commands.includes(command)
          ? `${label} · 此功能暂未接入`
          : multiple
            ? label
            : `${label} · 请先选择多个单元格`
      }
      disabled={locked || !multiple || !commands.includes(command)}
      onClick={run}
    >
      <Icon size={14} />
    </TextButton>
  );
  const extended = (
    <OfficeSheetExtendedTools
      alignmentAction={alignmentAction}
      wrapAction={wrapAction}
      numberFormatAction={numberFormatAction}
      mergeAction={
        <span className="office-sheet-split-command">
          {commandButton(actions[0]!)}
          <Dropdown
            trigger={['click']}
            destroyOnHidden
            menu={{
              ...officeSheetMenuLayout,
              items: [
                {
                  key: 'merge',
                  label: '合并单元格',
                  disabled: locked || !multiple || !commands.includes('mergeCells'),
                  onClick: actions[0]!.run
                },
                {
                  key: 'merge-center',
                  label: '合并并居中',
                  disabled: true,
                  title: '合并并居中 · 此功能暂未接入'
                },
                { type: 'divider' },
                {
                  key: 'unmerge',
                  label: '取消合并',
                  disabled: locked || !multiple || !commands.includes('unmergeCells'),
                  onClick: actions[1]!.run
                }
              ]
            }}
          >
            <TextButton
              type="text"
              size="small"
              className="office-sheet-split-arrow"
              aria-label="合并更多选项"
              title="合并更多选项"
            >
              <ChevronDown size={10} aria-hidden />
            </TextButton>
          </Dropdown>
        </span>
      }
    />
  );
  if (!active) return null;
  if (toolbarHidden)
    return (
      <div className="office-sheet-toolbar-shell is-hidden" role="toolbar" aria-label="选区编辑">
        <TextButton
          type="text"
          size="small"
          title="展开工具栏"
          aria-label="展开表格工具栏"
          aria-expanded={false}
          onClick={() => setToolbarHidden(false)}
        >
          <ChevronsDown size={14} />
        </TextButton>
      </div>
    );
  return (
    <div
      ref={toolbarRef}
      className={`office-sheet-toolbar-shell${toolbarHidden ? ' is-hidden' : ''}`}
      role="toolbar"
      aria-label="选区编辑"
    >
      <div className="office-context-actions office-sheet-range-actions office-sheet-visible-tools office-hover-actions">
        <Dropdown
          trigger={['click']}
          destroyOnHidden
          menu={{
            ...officeSheetMenuLayout,
            triggerSubMenuAction: 'click',
            expandIcon: <ChevronRight size={12} aria-hidden />,
            items: [
              {
                key: 'insert',
                label: '插入',
                children: officeSheetInsertItems(range)
              },
              {
                key: 'data',
                label: '数据',
                children: [
                  { key: 'pivot', label: '数据透视表', disabled: true },
                  { key: 'filter', label: '筛选', disabled: true },
                  {
                    key: 'sort',
                    label: '排序',
                    children: actions
                      .filter((action) => action.command === 'sortRange')
                      .map((action) => ({
                        key: action.label,
                        label: action.label,
                        disabled: locked || !multiple || !commands.includes(action.command),
                        onClick: action.run
                      }))
                  },
                  ...['条件格式', '分列', '分组', '数据验证', '下拉选项'].map((label) => ({
                    key: label,
                    label,
                    disabled: true
                  }))
                ]
              },
              { key: 'formula', label: '公式', children: officeSheetFormulaItems },
              { key: 'view', label: '视图', children: officeSheetViewItems(activeCell) }
            ]
          }}
        >
          <TextButton type="text" size="small" aria-label="表格菜单">
            <Menu size={14} />
            <span className="office-sheet-command-label">菜单</span>
            <ChevronDown size={12} />
          </TextButton>
        </Dropdown>
        <OfficeSuiteToolbar section="history" session={session} zoom={100} onZoom={() => {}} />
        <OfficePendingCommand label="格式刷" icon={PaintRoller} compact />
        <OfficePendingCommand label="清除格式" icon={Eraser} compact />
        <OfficeSheetInsertMenu range={range} />
        {formatActions}
        {showExtended ? extended : null}
      </div>
      <div className="office-sheet-toolbar-quick">
        <div className="office-sheet-overflow-trigger">
          <OfficeToolbarPopover
            placement="bottomRight"
            trigger={(open) => (
              <TextButton
                type="text"
                size="small"
                aria-label="更多表格工具"
                title="更多功能"
                aria-expanded={open}
              >
                <MoreHorizontal size={16} />
              </TextButton>
            )}
          >
            <div className="office-sheet-more-panel" role="group" aria-label="更多表格工具">
              {!showExtended ? extended : null}
              <div className="office-sheet-more-range">
                <OfficePendingCommand label="筛选" icon={Filter} compact />
                <OfficeSheetMenuButton
                  label="冻结"
                  icon={Snowflake}
                  items={officeSheetFreezeItems(activeCell)}
                />
                <OfficeSheetMenuButton
                  label="排序"
                  icon={ArrowDownAZ}
                  items={[
                    ...actions
                      .filter((action) => action.command === 'sortRange')
                      .map((action, index) => ({
                        key: action.label,
                        label: index === 0 ? '升序' : '降序',
                        title: `${action.label}，以首行为表头`,
                        disabled: locked || !multiple || !commands.includes(action.command),
                        onClick: action.run
                      })),
                    {
                      key: 'custom-sort',
                      label: '自定义排序',
                      disabled: true,
                      title: '自定义排序 · 此功能暂未接入'
                    }
                  ]}
                />
                <span className="office-sheet-split-command">
                  {commandButton(actions[4]!)}
                  <OfficeSheetMenuButton
                    label="求和更多选项"
                    items={officeSheetCommonFunctionItems}
                  />
                </span>
                <OfficeSheetMenuButton
                  label="数据"
                  icon={ListFilter}
                  items={officeSheetQuickDataItems(range)}
                />
                <OfficePendingCommand label="打印" icon={Printer} compact />
              </div>
            </div>
          </OfficeToolbarPopover>
        </div>
        <OfficePendingCommand label="查找和替换" icon={Search} compact />
        <TextButton
          type="text"
          size="small"
          title={toolbarHidden ? '展开工具栏' : '收起工具栏'}
          aria-label={toolbarHidden ? '展开表格工具栏' : '收起表格工具栏'}
          aria-expanded={!toolbarHidden}
          onClick={() => setToolbarHidden(!toolbarHidden)}
        >
          <ChevronDown size={14} />
        </TextButton>
      </div>
    </div>
  );
}

function OfficeSheetInsertMenu({ range }: { range: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown
      trigger={['click']}
      destroyOnHidden
      open={open}
      onOpenChange={setOpen}
      menu={{
        ...officeSheetMenuLayout,
        items: officeSheetInsertItems(range, true),
        triggerSubMenuAction: 'click',
        expandIcon: <ChevronRight size={12} aria-hidden />
      }}
    >
      <TextButton type="text" size="small" aria-label="表格插入" aria-expanded={open}>
        <Plus size={14} />
        <span className="office-sheet-command-label">插入</span>
        <ChevronDown size={12} />
      </TextButton>
    </Dropdown>
  );
}
