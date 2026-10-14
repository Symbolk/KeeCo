import { selectOption } from '../test/selectOption';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeWordTools } from './OfficeWordTools';
import { OfficeSheetTools } from './OfficeSheetTools';
import { OfficeSlideThumbnails } from './OfficeSlideThumbnails';
import { OfficeOutlineEditor } from './OfficeOutlineEditor';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);
const session = (inspect: Record<string, unknown>) =>
  ({
    values: {},
    staged: {},
    run: vi.fn(async () => true),
    stage: vi.fn(),
    document: { documentId: 'reference', version: 1, digest: 'test', result: { inspect } }
  }) as unknown as OfficeSession;

it('shows custom Word headings by their actual outline levels and keeps body out of the directory', () => {
  const focus = vi.fn();
  render(
    <OfficeWordTools
      session={session({
        blocks: [
          {
            blockId: 'a',
            type: 'paragraph',
            style: 'CompanySection',
            outlineLevel: 1,
            text: '公司章节'
          },
          { blockId: 'b', type: 'paragraph', style: 'Body', text: '正文内容' },
          { blockId: 'c', type: 'paragraph', style: 'Heading1', outlineLevel: 9, text: '降为正文' }
        ]
      })}
      activeBlock="a"
      onFocusBlock={focus}
    >
      <article>实际页面</article>
    </OfficeWordTools>
  );
  expect(screen.queryByRole('navigation', { name: '文档大纲' })).toBeNull();
  expect(screen.getByText('实际页面')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  const directory = screen.getByRole('navigation', { name: '文档大纲' });
  expect(within(directory).queryByText('正文内容')).toBeNull();
  expect(within(directory).queryByText('降为正文')).toBeNull();
  fireEvent.click(within(directory).getByRole('button', { name: '公司章节' }));
  expect(focus).toHaveBeenCalledWith('a');
});

it('applies WPS normal Word margins with distinct horizontal and vertical values', async () => {
  const value = session({ blocks: [] });
  render(<OfficeWordTools session={value} showLayout onFocusBlock={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  expect(screen.getByText(/暂无目录/)).toBeTruthy();
  await selectOption(
    screen.getByRole('combobox', { name: '页边距' }),
    '常规 · 上下 2.54 / 左右 3.18 cm'
  );
  expect(value.run).toHaveBeenCalledWith('transact', {
    commands: [
      {
        type: 'setPageLayout',
        pageLayout: { marginTopPt: 72, marginBottomPt: 72, marginLeftPt: 90, marginRightPt: 90 }
      }
    ]
  });
});

it('saves Word replace-all as one version-bound native command with exact hit count', async () => {
  const value = session({
    blocks: [
      { blockId: 'p1', type: 'paragraph', text: '旧词和旧词', editable: true },
      { blockId: 'p2', type: 'cell', text: '表格旧词', editable: true }
    ]
  });
  render(<OfficeWordTools session={value} onFocusBlock={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找内容' }), {
    target: { value: '旧词' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '替换内容' }), {
    target: { value: '新词' }
  });
  fireEvent.click(screen.getByRole('button', { name: '全部替换（全文） · 3' }));
  await waitFor(() =>
    expect(value.run).toHaveBeenCalledWith('transact', {
      baseVersion: 1,
      baseDigest: 'test',
      commands: [{ type: 'replaceAllText', find: '旧词', replacement: '新词', expectedMatches: 3 }]
    })
  );
  expect(value.stage).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByText('已保存替换 3 处')).toBeTruthy());
});

it('does not offer replace-all when a matched Word paragraph is unsafe', () => {
  const value = session({
    blocks: [{ blockId: 'p1', type: 'paragraph', text: '旧词', editable: false }]
  });
  render(<OfficeWordTools session={value} onFocusBlock={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找内容' }), {
    target: { value: '旧词' }
  });
  expect(
    screen.getByRole('button', { name: '全部替换（全文） · 1' }).hasAttribute('disabled')
  ).toBe(true);
  expect(screen.getByText(/不可安全替换/)).toBeTruthy();
  expect(value.run).not.toHaveBeenCalled();
});

it('keeps find and outline but removes every document-writing entry in reading mode', () => {
  const value = session({
    blocks: [{ blockId: 'p1', type: 'paragraph', text: '旧词正文', editable: true }]
  });
  render(<OfficeWordTools session={value} showLayout readOnly onFocusBlock={() => {}} />);
  // Layout selectors stay hidden even with showLayout while reading.
  expect(screen.queryByRole('combobox', { name: '纸张大小' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '页面方向' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '页边距' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
  const panel = screen.getByRole('search', { name: '查找文档文字' });
  fireEvent.change(within(panel).getByRole('textbox', { name: '查找内容' }), {
    target: { value: '旧词' }
  });
  // Find and occurrence navigation survive; replace disappears entirely.
  expect(within(panel).queryByRole('textbox', { name: '替换内容' })).toBeNull();
  expect(within(panel).queryByRole('combobox', { name: '替换范围' })).toBeNull();
  expect(within(panel).queryByRole('button', { name: /全部替换/ })).toBeNull();
  expect(within(panel).getByText('第 1 / 1 处')).toBeTruthy();
  expect(within(panel).getByRole('button', { name: '定位第 1 处' })).toBeTruthy();
  expect(value.run).not.toHaveBeenCalled();
  // The outline still navigates to matched paragraphs.
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  expect(screen.getByRole('navigation', { name: '文档大纲' })).toBeTruthy();
});

it('shows only supported range commands for a real selection without a function ribbon', () => {
  const value = session({});
  value.capabilities = {
    formatCapabilities: [{ format: 'xlsx', commands: ['setCellFormula'] }]
  } as OfficeSession['capabilities'];
  const sheet = { sheetId: 's1', name: '模板', rowCount: 2, cells: [] };
  const formula = vi.fn();
  const props = { session: value, sheet, activeCell: 'B2', onRange: () => {}, onFormula: formula };
  const { rerender } = render(<OfficeSheetTools {...props} range="B2" />);
  expect(screen.queryByRole('toolbar')).toBeNull();
  rerender(<OfficeSheetTools {...props} range="B2:B4" />);
  expect(screen.queryByRole('button', { name: '合并' })).toBeNull();
  expect(screen.queryByRole('button', { name: '按选区首列降序排序' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '求和' }));
  expect(formula).toHaveBeenCalledWith('B5', '=SUM(B2:B4)');
});

it('dispatches a contiguous-region sort with the header fixed when the engine mounts sortRange', () => {
  const value = session({});
  value.capabilities = {
    formatCapabilities: [{ format: 'xlsx', commands: ['sortRange'] }]
  } as OfficeSession['capabilities'];
  const sheet = { sheetId: 's1', name: '模板', rowCount: 2, cells: [] };
  const props = { session: value, sheet, activeCell: 'B2', onRange: () => {}, onFormula: () => {} };
  render(<OfficeSheetTools {...props} range="B2:B4" />);
  fireEvent.click(screen.getByRole('button', { name: '按选区首列降序排序' }));
  expect(value.run).toHaveBeenCalledWith('transact', {
    commands: [
      {
        type: 'sortRange',
        sheetId: 's1',
        range: 'B2:B4',
        sortColumn: 1,
        header: true,
        descending: true
      }
    ]
  });
});

it('dispatches a value filter on the selection column when the engine mounts filterRange', () => {
  const value = session({});
  value.capabilities = {
    formatCapabilities: [{ format: 'xlsx', commands: ['filterRange'] }]
  } as OfficeSession['capabilities'];
  const sheet = {
    sheetId: 's1',
    name: '模板',
    rowCount: 4,
    cells: [
      { cell: 'B2', value: '名字' },
      { cell: 'B3', value: '甲' },
      { cell: 'B4', value: '乙' }
    ]
  };
  const props = { session: value, sheet, activeCell: 'B2', onRange: () => {}, onFormula: () => {} };
  render(<OfficeSheetTools {...props} range="B2:B4" />);
  fireEvent.click(screen.getByRole('button', { name: '按选区首列筛选' }));
  const panel = screen.getByRole('dialog', { name: '值筛选' });
  // The header cell is not part of the distinct value list; unchecking 乙 keeps 甲 only.
  fireEvent.click(within(panel).getByRole('checkbox', { name: '保留 乙' }));
  fireEvent.click(within(panel).getByRole('button', { name: '应用筛选' }));
  expect(value.run).toHaveBeenCalledWith('transact', {
    commands: [{ type: 'filterRange', sheetId: 's1', range: 'B2:B4', column: 1, values: ['甲'] }]
  });
  expect(screen.queryByRole('dialog', { name: '值筛选' })).toBeNull();
});

it('clears an active filter on its recorded range instead of the current selection', () => {
  const value = session({});
  value.capabilities = {
    formatCapabilities: [{ format: 'xlsx', commands: ['filterRange'] }]
  } as OfficeSession['capabilities'];
  const sheet = {
    sheetId: 's1',
    name: '模板',
    rowCount: 4,
    cells: [],
    filter: { range: 'A1:B4', column: 1, values: ['甲'] }
  };
  const props = { session: value, sheet, activeCell: 'B2', onRange: () => {}, onFormula: () => {} };
  render(<OfficeSheetTools {...props} range="B2:B4" />);
  // A live filter owns its range, so the toolbar shows it and clears the recorded ref.
  expect(screen.getByRole('button', { name: '筛选生效中（A 列）' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(value.run).toHaveBeenCalledWith('transact', {
    commands: [{ type: 'filterRange', sheetId: 's1', range: 'A1:B4', values: null }]
  });
});

it('derives chart defaults from the selection and collapses pie to one series', () => {
  const value = session({});
  value.capabilities = {
    formatCapabilities: [{ format: 'xlsx', commands: ['insertChart'] }]
  } as OfficeSession['capabilities'];
  const sheet = {
    sheetId: 's1',
    name: '模板',
    rowCount: 4,
    cells: [
      { cell: 'A1', value: '品类' },
      { cell: 'B1', value: '数量' },
      { cell: 'C1', value: '金额' },
      { cell: 'A2', value: '甲' },
      { cell: 'A3', value: '乙' },
      { cell: 'A4', value: '丙' },
      { cell: 'B2', value: '3' },
      { cell: 'B3', value: '5' },
      { cell: 'B4', value: '7' },
      { cell: 'C2', value: '30' },
      { cell: 'C3', value: '50' },
      { cell: 'C4', value: '70' }
    ]
  };
  const props = { session: value, sheet, activeCell: 'A2', onRange: () => {}, onFormula: () => {} };
  render(<OfficeSheetTools {...props} range="A1:C4" />);
  fireEvent.click(screen.getByRole('button', { name: '插入图表' }));
  const dialog = screen.getByRole('dialog', { name: '插入图表' });
  // Defaults come from the header-included selection: column A is the category
  // range below the header, every later column one series named by its header,
  // and the anchor sits just right of the selection.
  expect(screen.getByText('图表将插入在 D1（选区右侧）；分类与系列范围均指向本表')).toBeTruthy();
  expect(
    (within(dialog).getByRole('textbox', { name: '分类范围' }) as HTMLInputElement).value
  ).toBe('A2:A4');
  expect(
    (within(dialog).getByRole('textbox', { name: '系列 1 范围' }) as HTMLInputElement).value
  ).toBe('B2:B4');
  expect(within(dialog).getByText(/系列 1 范围（名称 数量）/)).toBeTruthy();
  expect(
    (within(dialog).getByRole('textbox', { name: '系列 2 范围' }) as HTMLInputElement).value
  ).toBe('C2:C4');
  fireEvent.change(within(dialog).getByRole('textbox', { name: '图表标题' }), {
    target: { value: '销量' }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '插入' }));
  expect(value.run).toHaveBeenCalledWith('transact', {
    commands: [
      {
        type: 'insertChart',
        sheetId: 's1',
        anchor: 'D1',
        chartType: 'bar',
        title: '销量',
        categories: 'A2:A4',
        series: [
          { range: 'B2:B4', name: '数量' },
          { range: 'C2:C4', name: '金额' }
        ]
      }
    ]
  });
  expect(screen.queryByRole('dialog', { name: '插入图表' })).toBeNull();
  // Pie keeps only the first series, with the same derived anchor and categories.
  fireEvent.click(screen.getByRole('button', { name: '插入图表' }));
  const pieDialog = screen.getByRole('dialog', { name: '插入图表' });
  fireEvent.change(within(pieDialog).getByRole('combobox', { name: '图表类型' }), {
    target: { value: 'pie' }
  });
  expect(within(pieDialog).getByText('饼图仅取第一个系列')).toBeTruthy();
  fireEvent.click(within(pieDialog).getByRole('button', { name: '插入' }));
  expect(value.run).toHaveBeenLastCalledWith('transact', {
    commands: [
      {
        type: 'insertChart',
        sheetId: 's1',
        anchor: 'D1',
        chartType: 'pie',
        categories: 'A2:A4',
        series: [{ range: 'B2:B4', name: '数量' }]
      }
    ]
  });
});

it('retains the PPT outline mode across document refreshes and supports arrow-key navigation', () => {
  const select = vi.fn();
  const slide = {
    slideId: 's1',
    elements: [
      {
        elementId: 'e1',
        kind: 'shape',
        name: 'Title',
        capability: 'editable',
        text: '真实标题',
        paragraphs: []
      }
    ]
  };
  const renderSlide = vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const { rerender } = render(
    <OfficeSlideThumbnails
      slides={[slide]}
      selected={0}
      activeSvg=""
      renderSlide={renderSlide}
      onSelect={select}
    />
  );
  fireEvent.keyDown(screen.getByRole('tab', { name: '幻灯片' }), {
    key: 'ArrowRight'
  });
  expect(screen.getByRole('tab', { name: '大纲' }).getAttribute('aria-selected')).toBe('true');
  rerender(
    <OfficeSlideThumbnails
      slides={[slide, { ...slide, slideId: 's2' }]}
      selected={0}
      activeSvg=""
      renderSlide={renderSlide}
      onSelect={select}
    />
  );
  expect(screen.getByRole('tab', { name: '大纲' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(screen.getByRole('button', { name: '第 1 页：真实标题' }), {
    key: 'ArrowDown'
  });
  expect(select).toHaveBeenCalledWith(1);
});

it('lets an Excel outline clear an existing format template without rewriting content', async () => {
  const value = session({ sheets: [{ sheetId: 's1', name: '当前表', rowCount: 1, cells: [] }] });
  render(
    <OfficeOutlineEditor
      session={value}
      onClose={() => {}}
      generation={{
        id: 'generation',
        title: '报告',
        format: 'xlsx',
        status: 'planned',
        completedPages: 0,
        pages: [
          {
            title: '第一表',
            purpose: '说明收入',
            status: 'pending',
            templateSheetId: 'sheet-format-old',
            templateSheetName: '收入模板'
          }
        ]
      }}
    />
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '大纲第 1 页工作表模板' }));
  fireEvent.click(screen.getByText('常规表格', { exact: true }));
  fireEvent.click(screen.getByRole('button', { name: '保存大纲' }));
  expect(value.run).toHaveBeenCalledWith('updateoutline', {
    outline: { pages: [{ pageIndex: 1, templateSheetId: '' }], appendPages: [], removePages: [] }
  });
});
