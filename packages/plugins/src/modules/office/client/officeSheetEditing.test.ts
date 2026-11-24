import { expect, it } from 'vitest';
import { sheetSortValues, sheetSplitValues } from './officeSheetEditing';

function cells(values: Record<string, string>) {
  return new Map(
    Object.entries(values).map(([cell, value]) => [cell, { cell, value, rawValue: value }])
  );
}

it('sorts a selection by its first column and keeps the header row in place', () => {
  const sorted = sheetSortValues(
    cells({
      A1: '名称',
      B1: '数量',
      A2: '苹果',
      B2: '3',
      A3: '香蕉',
      B3: '1',
      A4: '橙子',
      B4: '2'
    }),
    's1',
    'A1:B4',
    false,
    true
  );
  expect(sorted?.command).toMatchObject({
    type: 'setRangeValues',
    sheetId: 's1',
    range: 'A2:B4',
    parseFormulas: true
  });
  expect(sorted?.command).toMatchObject({
    values: [
      ['橙子', 2],
      ['苹果', 3],
      ['香蕉', 1]
    ]
  });
});

it('sorts numbers numerically and text alphabetically, numbers first', () => {
  const sorted = sheetSortValues(
    cells({ A1: '10', A2: '2', A3: '苹果', A4: '香蕉' }),
    's1',
    'A1:A4',
    false,
    false
  );
  expect(sorted?.command).toMatchObject({
    values: [[2], [10], ['苹果'], ['香蕉']]
  });
});

it('reverses the order when descending', () => {
  const sorted = sheetSortValues(cells({ A1: '1', A2: '3', A3: '2' }), 's1', 'A1:A3', true, false);
  expect(sorted?.command).toMatchObject({ values: [[3], [2], [1]] });
});

it('does nothing for a single row or a header with no data rows', () => {
  expect(sheetSortValues(cells({ A1: '1' }), 's1', 'A1:A1', false, false)).toBeUndefined();
  expect(sheetSortValues(cells({ A1: 'h', A2: 'x' }), 's1', 'A1:A2', false, true)).toBeUndefined();
});

it('does nothing when the selected range is not fully loaded', () => {
  expect(sheetSortValues(cells({ A1: 'h', A2: '2' }), 's1', 'A1:A3', false, true)).toBeUndefined();
});

it('splits the leftmost column on the chosen delimiter and keeps empty fields', () => {
  const split = sheetSplitValues(cells({ A1: '张,三', A2: '李,四,五' }), 's1', 'A1:A2', 'comma');
  expect(split?.range).toBe('A1:C2');
  expect(split?.command).toMatchObject({
    type: 'setRangeValues',
    sheetId: 's1',
    range: 'A1:C2',
    values: [
      ['张', '三', ''],
      ['李', '四', '五']
    ]
  });
  expect(split?.values['cell:s1:C1']).toBe('');
});

it('supports tab, semicolon and space delimiters', () => {
  expect(sheetSplitValues(cells({ A1: 'a\tb' }), 's1', 'A1:A1', 'tab')?.command).toMatchObject({
    values: [['a', 'b']]
  });
  expect(sheetSplitValues(cells({ A1: 'a;b' }), 's1', 'A1:A1', 'semicolon')?.command).toMatchObject(
    { values: [['a', 'b']] }
  );
  expect(sheetSplitValues(cells({ A1: 'a b' }), 's1', 'A1:A1', 'space')?.command).toMatchObject({
    values: [['a', 'b']]
  });
});

it('converts plain numbers but preserves identifiers and leading zeros', () => {
  const split = sheetSplitValues(cells({ A1: '007,42,3.5' }), 's1', 'A1:A1', 'comma');
  expect(split?.command).toMatchObject({ values: [['007', 42, 3.5]] });
});

it('does nothing when no cell contains the delimiter', () => {
  expect(sheetSplitValues(cells({ A1: 'plain' }), 's1', 'A1:A1', 'comma')).toBeUndefined();
  expect(sheetSplitValues(cells({}), 's1', 'A1:A3', 'comma')).toBeUndefined();
});

it('never splits a formula cell, which holds a computed value', () => {
  const formulaCells = new Map([['A1', { cell: 'A1', formula: 'A2&","&B2', value: 'x,y' }]]);
  expect(sheetSplitValues(formulaCells, 's1', 'A1:A1', 'comma')).toBeUndefined();
});
