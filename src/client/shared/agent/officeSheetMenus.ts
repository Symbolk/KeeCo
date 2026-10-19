import type { MenuProps } from '@keeco/components/basic';
import { sheetColumnName, sheetRange } from './officeSheetEditing';

type Items = NonNullable<MenuProps['items']>;
/** Shift tall nested menus into the viewport instead of only flipping their anchor. */
export const officeSheetMenuLayout: Pick<MenuProps, 'rootClassName' | 'builtinPlacements'> = {
  rootClassName: 'office-sheet-command-menu',
  builtinPlacements: {
    rightTop: { points: ['tl', 'tr'], overflow: { adjustX: true, adjustY: true, shiftY: true } },
    leftTop: { points: ['tr', 'tl'], overflow: { adjustX: true, adjustY: true, shiftY: true } }
  }
};

const pending = (key: string, label: string) => ({
  key,
  label,
  disabled: true,
  title: `${label} · 此功能暂未接入`
});
const pendingItems = (prefix: string, labels: string[]): Items =>
  labels.map((label) => pending(`${prefix}:${label}`, label));

/** Labels and order were observed in the WorkBuddy sheet editor; no new write commands. */
export function officeSheetInsertItems(range: string, quick = false): Items {
  const selected = sheetRange(range);
  const rows = selected ? selected.bottom - selected.top + 1 : 1;
  const columns = selected ? selected.right - selected.left + 1 : 1;
  const rowItems = {
    key: 'insert-rows',
    label: quick ? '行列' : '插入行列',
    children: pendingItems('insert-rows', [
      `在上方插入${rows}行`,
      `在下方插入${rows}行`,
      `在左侧插入${columns}列`,
      `在右侧插入${columns}列`
    ])
  };
  const cells = {
    key: 'insert-cells',
    label: '单元格',
    children: pendingItems('insert-cells', [
      '插入单元格，现有单元格右移',
      '插入单元格，现有单元格下移'
    ])
  };
  const objects = pendingItems('insert-object', ['图表', '迷你图', '形状', '链接']);
  const pivot = pending('insert-pivot', '数据透视表');
  if (quick)
    return [
      {
        key: 'insert-image',
        label: '图片',
        children: [pending('insert-floating-image', '浮动图片')]
      },
      ...objects,
      pivot,
      pending('insert-slicer', '创建切片器'),
      { type: 'divider' },
      rowItems,
      cells
    ];
  return [pivot, rowItems, cells, ...objects, pending('insert-floating-image', '浮动图片')];
}

export const officeSheetCommonFunctionItems = pendingItems('formula-common', [
  'SUM 求和',
  'AVERAGE 平均值',
  'COUNT 计数值',
  'MAX 最大值',
  'MIN 最小值',
  'ID 身份证',
  'LOOKUP',
  'INT',
  'ISNA',
  '更多函数'
]);

export const officeSheetFormulaItems: Items = [
  {
    key: 'formula-common',
    label: '常用函数',
    children: officeSheetCommonFunctionItems
  },
  ...pendingItems('formula-category', [
    '财务',
    '日期与时间',
    '数学与三角函数',
    '统计',
    '查找与引用',
    '文本',
    '逻辑',
    '信息',
    '工程',
    '数据库',
    '兼容性',
    '特色函数'
  ]),
  { type: 'divider' },
  ...pendingItems('formula-tools', ['名称管理', '快速创建', '计算选项'])
];

export function officeSheetFreezeItems(activeCell: string): Items {
  const cell = sheetRange(activeCell);
  const atCell = cell ? `冻结至第${cell.top}行${sheetColumnName(cell.left)}列` : '冻结至当前单元格';
  return pendingItems('view-freeze', ['冻结首行', '冻结首列', atCell, '取消冻结']);
}

export function officeSheetQuickDataItems(range: string): Items {
  const selected = sheetRange(range);
  const columns = selected
    ? `${sheetColumnName(selected.left)} - ${sheetColumnName(selected.right)}`
    : '';
  const rows = selected ? `${selected.top} - ${selected.bottom}` : '';
  return pendingItems('quick-data', [
    '数据验证',
    '条件格式',
    '分列',
    `将 [${columns}] 列分为一组`,
    `取消 [${columns}] 列分组`,
    `将 [${rows}] 行分为一组`,
    `取消 [${rows}] 行分组`
  ]);
}

export function officeSheetViewItems(activeCell: string): Items {
  return [
    {
      key: 'view-freeze',
      label: '冻结窗格',
      children: officeSheetFreezeItems(activeCell)
    },
    {
      key: 'view-size',
      label: '行高列宽',
      children: pendingItems('view-size', [
        '行高设为…',
        '自动设置行高',
        '列宽设为…',
        '恢复默认列宽',
        '自动设置列宽',
        '自动调整行高与列宽'
      ])
    },
    {
      key: 'view-zoom',
      label: '显示比例',
      children: pendingItems(
        'view-zoom',
        [25, 50, 75, 100, 125, 150, 200, 300, 400].map((value) => `${value}%`)
      )
    },
    {
      key: 'view-theme',
      label: '深色模式',
      children: pendingItems('view-theme', ['浅色模式', '深色模式', '跟随系统', '表格智能反色'])
    },
    pending('view-grid', '隐藏网格线'),
    { type: 'divider' },
    pending('view-filter', '筛选')
  ];
}
