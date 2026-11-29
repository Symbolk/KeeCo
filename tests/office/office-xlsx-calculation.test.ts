import { describe, expect, test } from 'vitest';
import { calculateSheetCells } from '../../packages/plugins/src/modules/office/service/src/xlsx-calculation.js';

const cell = (cell: string, row: number, column: number, formula = '', rawValue = '1') => ({
  cell,
  row,
  column,
  formula,
  value: rawValue,
  rawValue,
  type: 'n'
});

function calculate(formula: string, source = [cell('A1', 1, 1, '#REF!A1')]) {
  return calculateSheetCells([...source, cell('C1', 1, 3, formula)], ['C1']);
}

function expectNumber(formula: string, value: string) {
  const result = calculate(formula);
  expect(result.get('C1')).toEqual({ value, rawValue: value, type: 'n' });
  expect(result.deferred.size).toBe(0);
}

describe('deleted-sheet reference calculation', () => {
  test.each([
    ['IFERROR(#REF!A1,0)', '0'],
    ['IFERROR(SUM(#REF!$A$1:$A$2),0)', '0'],
    ['IF(FALSE,#REF!A1,7)', '7'],
    ['IFERROR(A1,0)', '0']
  ])('evaluates error handling and selected branches in %s', (formula, expected) => {
    expectNumber(formula, expected);
  });

  test.each(['#REF!A1*2', 'SUM(#REF!A1:A2)', 'A1+1'])(
    'propagates an unhandled error in %s',
    (formula) => {
      const result = calculate(formula);
      expect(result.get('C1')).toEqual({ value: '#REF!', rawValue: '#REF!', type: 'e' });
      expect(result.deferred.size).toBe(0);
    }
  );

  test('preserves quoted strings containing broken-reference text', () => {
    expect(calculate('"x #REF!A1 y"').get('C1')).toEqual({
      value: 'x #REF!A1 y',
      rawValue: 'x #REF!A1 y',
      type: 'str'
    });
  });
});
