import { describe, expect, test } from 'vitest';
import { zipFromParts } from '@keeco/office-kernel';
import { XlsxFormatEngine } from '../../packages/office/src/xlsx-format.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
const SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

/** A1=2, A2=5, A3=3 numbers; B1 text; C1 boolean; D1 stored #REF! error. */
function fixture(sheetXml?: string): Uint8Array {
  return zipFromParts({
    '[Content_Types].xml': bytes(
      `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml/worksheet+xml"/></Types>`
    ),
    'xl/workbook.xml': bytes(
      `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId8" Type="${REL}/worksheet" Target="worksheets/sheet9.xml"/></Relationships>`
    ),
    'xl/worksheets/sheet9.xml': bytes(
      sheetXml ??
        `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1" t="inlineStr"><is><t>标签</t></is></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><v>#REF!</v></c></row><row r="2"><c r="A2"><v>5</v></c></row><row r="3"><c r="A3"><v>3</v></c></row></sheetData></worksheet>`
    ),
    'xl/styles.xml': bytes(`<styleSheet xmlns="${SHEET}"/>`)
  });
}

describe('XLSX minimum formula functions', () => {
  test('evaluates the minimum function set with Excel range semantics', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture();
    const formulas = [
      ['F1', 'AVERAGE(A1:A3)', '3.33333333333333'],
      ['F2', 'MIN(A1:A3)', '2'],
      ['F3', 'MAX(A1:A3)', '5'],
      // Text and booleans never count as numbers; COUNTA counts everything.
      ['F4', 'COUNT(A1:C1)', '1'],
      ['F5', 'COUNTA(A1:C1)', '3'],
      // ROUND is half away from zero and accepts negative places.
      ['F6', 'ROUND(123.456,2)', '123.46'],
      ['F7', 'ROUND(123.456,-1)', '120'],
      ['F8', 'ROUND(-2.5,0)', '-3'],
      ['F9', 'ABS(-4)', '4'],
      // INT floors toward negative infinity like Excel.
      ['F10', 'INT(-1.5)', '-2'],
      ['F11', 'SQRT(9)', '3'],
      ['F12', 'POWER(2,10)', '1024'],
      // MOD takes the divisor's sign.
      ['F13', 'MOD(-3,2)', '1'],
      ['F14', 'MOD(7,0)', '#DIV/0!'],
      ['F15', 'SQRT(-1)', '#NUM!'],
      // No numeric values at all: AVERAGE is an honest #DIV/0!, MIN is 0.
      ['F16', 'AVERAGE(B1:C1)', '#DIV/0!'],
      ['F17', 'MIN(B1:C1)', '0'],
      // Aggregators compose with scalars and nested functions.
      ['F18', 'SUM(A1:A3,10,POWER(2,2))', '24']
    ];
    const saved = engine.apply(
      source,
      formulas.map(([cell, formula]) => ({
        type: 'setCellFormula' as const,
        sheetId: 's5',
        cell: cell!,
        formula: formula!
      }))
    );
    const cells = (saved.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>)[0]!
      .cells;
    for (const [address, formula, value] of formulas) {
      expect(cells.find((cell) => cell['cell'] === address)).toMatchObject({
        formula,
        value,
        calculation: 'calculated',
        kind: value!.startsWith('#') ? 'error' : 'number'
      });
    }
  });

  test('applies Excel power semantics: unary sign binds before ^, chain is left-associative', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>2</v></c></row></sheetData></worksheet>`
    );
    const formulas = [
      ['B1', '-2^2', '4'],
      ['B2', '2^-2', '0.25'],
      ['B3', '2^3^2', '64'],
      ['B4', '2^10', '1024'],
      ['B5', '-A1^2', '4'],
      ['B6', '0^0', '#NUM!'],
      ['B7', '0^-1', '#DIV/0!'],
      ['B8', '(-8)^0.5', '#NUM!']
    ];
    const saved = engine.apply(
      source,
      formulas.map(([cell, formula]) => ({
        type: 'setCellFormula' as const,
        sheetId: 's5',
        cell: cell!,
        formula: formula!
      }))
    );
    const cells = (saved.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>)[0]!
      .cells;
    for (const [address, formula, value] of formulas) {
      expect(cells.find((cell) => cell['cell'] === address)).toMatchObject({
        formula,
        value,
        calculation: 'calculated',
        kind: value!.startsWith('#') ? 'error' : 'number'
      });
    }
  });

  test('propagates typed errors but keeps text-skipping range semantics distinct', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture();
    const formulas = [
      // Stored error cells propagate through ranges and scalar arithmetic.
      ['G1', 'SUM(A1:A3,D1)', '#REF!'],
      ['G2', 'D1+1', '#REF!'],
      // COUNT ignores range errors; COUNTA counts them as present.
      ['G3', 'COUNT(A1:A3,D1)', '3'],
      ['G4', 'COUNTA(A1:A3,D1)', '4'],
      // Computed failures flow through formula chains.
      ['G5', '1/0', '#DIV/0!'],
      ['G6', 'G5+1', '#DIV/0!'],
      ['G7', 'G5*0', '#DIV/0!'],
      // Scalar arithmetic over text is #VALUE!; the same text in a SUM range
      // argument is skipped — both Excel behaviors side by side.
      ['G8', 'B1*2', '#VALUE!'],
      ['G9', 'SUM(B1)', '0'],
      ['G10', 'SUM(B1,A1)', '2']
    ];
    const saved = engine.apply(
      source,
      formulas.map(([cell, formula]) => ({
        type: 'setCellFormula' as const,
        sheetId: 's5',
        cell: cell!,
        formula: formula!
      }))
    );
    const cells = (saved.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>)[0]!
      .cells;
    for (const [address, formula, value] of formulas) {
      expect(cells.find((cell) => cell['cell'] === address)).toMatchObject({
        formula,
        value,
        calculation: 'calculated',
        kind: value!.startsWith('#') ? 'error' : 'number'
      });
    }
  });

  test('keeps the honesty boundary: unsupported inputs stay deferred, never guessed', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture();
    const formulas = [
      ['H1', 'VLOOKUP(1,A1:A3,2)'],
      ['H2', 'Data!A1+1'],
      ['H3', 'SUM(A1:A5001)'],
      ['H4', 'UNKNOWNFN(1)'],
      ['H5', 'SUM(H5)'],
      // Cycles across two cells stay deferred both ways.
      ['H6', 'H7+1'],
      ['H7', 'H6+1'],
      // A range where a scalar is required is a typed #VALUE!, not a fold.
      ['H8', 'ROUND(A1:B1,0)', '#VALUE!'],
      ['H9', 'SUM(A1,)']
    ];
    const saved = engine.apply(
      source,
      formulas.map(([cell, formula]) => ({
        type: 'setCellFormula' as const,
        sheetId: 's5',
        cell: cell!,
        formula: formula!
      }))
    );
    const cells = (saved.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>)[0]!
      .cells;
    for (const [address, formula, value] of formulas) {
      expect(cells.find((cell) => cell['cell'] === address)).toMatchObject({
        formula,
        calculation: value === undefined ? 'deferred' : 'calculated',
        ...(value === undefined ? {} : { value, kind: value!.startsWith('#') ? 'error' : 'number' })
      });
    }
  });

  test('stores typed failures as OOXML error cells and heals them when inputs recover', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="D1" t="e"><v>#DIV/0!</v></c></row></sheetData></worksheet>`
    );
    const failing = engine.apply(source, [
      { type: 'setCellFormula', sheetId: 's5', cell: 'F1', formula: 'SUM(D1)' }
    ]);
    const failingCells = (
      failing.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>
    )[0]!.cells;
    expect(failingCells.find((cell) => cell['cell'] === 'F1')).toMatchObject({
      value: '#DIV/0!',
      kind: 'error',
      calculation: 'calculated'
    });
    const failingXml = new TextDecoder().decode(
      new OoxmlPackage(failing.document).part('xl/worksheets/sheet9.xml')
    );
    expect(failingXml).toContain('<c r="F1" t="e"><f>SUM(D1)</f><v>#DIV/0!</v></c>');

    // Healing the input recomputes the formula and drops the stale t="e", so
    // other readers see a plain numeric cell, not a mislabeled error.
    const healed = engine.apply(failing.document, [
      { type: 'setTableCell', sheetId: 's5', cell: 'D1', number: 10 }
    ]);
    const healedCells = (
      healed.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>
    )[0]!.cells;
    expect(healedCells.find((cell) => cell['cell'] === 'F1')).toMatchObject({
      value: '10',
      kind: 'number',
      calculation: 'calculated'
    });
    const healedXml = new TextDecoder().decode(
      new OoxmlPackage(healed.document).part('xl/worksheets/sheet9.xml')
    );
    expect(healedXml).toContain('<f>SUM(D1)</f><v>10</v>');
    expect(healedXml).not.toMatch(/r="F1"[^>]*t="e"/);
  });
});
