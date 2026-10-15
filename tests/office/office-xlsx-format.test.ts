import { describe, expect, test } from 'vitest';
import { parseZip, zipFromParts } from '@keeco/office-kernel';
import { XlsxFormatEngine } from '../../packages/office/src/xlsx-format.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
const SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

function fixture(sheetXml?: string): Uint8Array {
  return zipFromParts({
    '[Content_Types].xml': bytes(
      `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
    ),
    'xl/workbook.xml': bytes(
      `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId8" Type="${REL}/worksheet" Target="worksheets/sheet9.xml"/></Relationships>`
    ),
    'xl/worksheets/sheet9.xml': bytes(
      sheetXml ??
        `<worksheet xmlns="${SHEET}"><sheetViews><sheetView><pane state="frozen" ySplit="1" xSplit="2"/></sheetView></sheetViews><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>A2+1</f><v>3</v></c><c r="C1" s="1" t="inlineStr"><is><t>Inline</t></is></c></row><row r="2"><c r="A2"><v>2</v></c></row></sheetData><mergeCells><mergeCell ref="D1:E1"/></mergeCells></worksheet>`
    ),
    'xl/styles.xml': bytes(
      `<styleSheet xmlns="${SHEET}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts><fonts count="2"><font><name val="Calibri"/></font><font><b/><i/><sz val="12"/><name val="Arial"/><color rgb="FF336699"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF3FA"/></patternFill></fill></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0" numFmtId="0"/><xf fontId="1" fillId="1" borderId="0" numFmtId="164"><alignment horizontal="center" wrapText="1"/></xf></cellXfs></styleSheet>`
    ),
    'xl/sharedStrings.xml': bytes(
      `<sst xmlns="${SHEET}"><si><r><t>Hel</t></r><r><t>lo</t></r></si></sst>`
    ),
    'custom/unknown.bin': Uint8Array.from([7, 8, 9])
  });
}

describe('XLSX read computation', () => {
  test('edits paired empty worksheet elements without treating them as self-closing tags', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetViews></sheetViews><cols></cols><sheetData></sheetData><mergeCells></mergeCells></worksheet>`
    );
    const edited = engine.apply(source, [
      { type: 'freezePanes', sheetId: 's5', frozenRows: 1, frozenColumns: 0 },
      { type: 'setColumnWidth', sheetId: 's5', column: 'B', width: 18 },
      { type: 'setRowHeight', sheetId: 's5', row: 2, height: 24 },
      { type: 'setTableCell', sheetId: 's5', cell: 'B2', value: '现场验收' },
      { type: 'mergeCells', sheetId: 's5', range: 'C1:D1' }
    ]);
    expect(edited.metadata).toMatchObject({
      sheets: [
        {
          cells: [{ cell: 'B2', value: '现场验收' }],
          frozenRows: 1,
          mergedCells: ['C1:D1'],
          rowHeights: { 2: 24 },
          columnWidths: { B: 18 }
        }
      ]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml).toContain('<sheetData><row r="2"');
    expect(xml).toContain('<cols><col min="2"');
    expect(xml).toContain('<mergeCells count="1"><mergeCell ref="C1:D1"/></mergeCells>');
    expect(engine.inspect(edited.document).metadata).toMatchObject(edited.metadata);

    const pairedRow = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"></row></sheetData></worksheet>`
    );
    expect(
      engine.apply(pairedRow, [{ type: 'setTableCell', sheetId: 's5', cell: 'A1', number: 7 }])
        .metadata
    ).toMatchObject({ sheets: [{ cells: [{ cell: 'A1', value: '7' }] }] });
  });

  test('creates an interoperable blank workbook and preserves it through edit and export', () => {
    const engine = new XlsxFormatEngine();
    const created = engine.create('  Q3 & <预算>  ');
    expect(created.metadata).toEqual({ kind: 'xlsx', title: 'Q3 & <预算>', state: 'created' });
    const archive = new OoxmlPackage(created.document);
    expect(archive.names()).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        '_rels/.rels',
        'docProps/core.xml',
        'xl/workbook.xml',
        'xl/_rels/workbook.xml.rels',
        'xl/worksheets/sheet1.xml',
        'xl/styles.xml'
      ])
    );
    expect(new TextDecoder().decode(archive.part('docProps/core.xml'))).toContain(
      '<dc:title>Q3 &amp; &lt;预算&gt;</dc:title>'
    );
    expect(engine.inspect(created.document).metadata).toMatchObject({
      sheets: [
        {
          sheetId: 's1',
          name: '数据',
          rowCount: 1,
          cells: [{ cell: 'A1', value: 'Q3 & <预算>', format: { fontName: '宋体' } }]
        }
      ]
    });
    const edited = engine.apply(created.document, [
      { type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 42 }
    ]);
    expect(edited.metadata).toMatchObject({
      sheets: [
        {
          cells: [
            { cell: 'A1', value: 'Q3 & <预算>' },
            { cell: 'B2', value: '42' }
          ]
        }
      ]
    });
    expect(engine.export(edited.document)).toMatchObject({
      document: edited.document,
      metadata: { kind: 'xlsx', title: 'Q3 & <预算>' }
    });
    expect(engine.create('').metadata).toMatchObject({ title: '未命名工作簿' });
    expect(() => engine.create('bad\u0000title')).toThrow(/invalid XML text/);
    expect(engine.capabilities()).toMatchObject({
      available: true,
      commands: expect.arrayContaining(['setTableCell', 'setCellFormula', 'setRangeValues'])
    });
  });

  test('resolves workbook relationships, shared strings, formulas and a bounded window', () => {
    const content = fixture();
    const engine = new XlsxFormatEngine();
    const inspected = engine.inspect(content);
    expect(inspected.document).toBe(content);
    expect(inspected.metadata).toMatchObject({
      kind: 'xlsx',
      partial: true,
      statistics: { sheets: 1, rows: 2 },
      sheets: [
        {
          sheetId: 's5',
          name: 'Data',
          rowCount: 2,
          columnCount: 3,
          cells: [
            { cell: 'A1', value: 'Hello', formula: '' },
            { cell: 'B1', value: '3', formula: 'A2+1', calculation: 'calculated' },
            {
              cell: 'C1',
              value: 'Inline',
              format: {
                bold: true,
                italic: true,
                fontName: 'Arial',
                fontSizePt: 12,
                textColor: '#336699',
                fillColor: '#EEF3FA',
                align: 'center',
                wrapText: true,
                numberFormat: '0.00'
              }
            },
            { cell: 'A2', value: '2' }
          ],
          mergedCells: ['D1:E1'],
          frozenRows: 1,
          frozenColumns: 2
        }
      ]
    });
    const selected = engine.inspect(content, {
      sheetId: 's5',
      rowStart: 2,
      columnStart: 1,
      rowCount: 1,
      columnCount: 2
    });
    expect(selected.metadata).toMatchObject({
      sheets: [
        {
          window: { rowStart: 2, columnStart: 1, rowCount: 1, columnCount: 2 },
          cells: [{ cell: 'A2', value: '2' }]
        }
      ]
    });
    expect(engine.search(content, 'Hello').metadata).toMatchObject({
      textSearch: {
        coverage: 'workbook',
        matchCount: 1,
        replaceable: false,
        locations: [{ sheetId: 's5', cell: 'A1', value: 'Hello' }]
      }
    });
    expect(engine.search(content, '3', { sheetId: 's5', cell: 'B1' }).metadata).toMatchObject({
      textSearch: {
        coverage: 'selectedWindow',
        matchCount: 1,
        locations: [{ cell: 'B1', formula: 'A2+1', calculation: 'cachedUnverified' }]
      }
    });
    expect(engine.search(content, 'Hello', { sheetId: 's5', cell: 'B1' }).metadata).toMatchObject({
      textSearch: { matchCount: 0 }
    });
    expect(engine.export(content).document).toBe(content);
    expect(
      parseZip(engine.export(content).document).entries.find(
        (entry) => entry.name === 'custom/unknown.bin'
      )?.localRecord
    ).toEqual(
      parseZip(content).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
  });

  test('calculates safe live formulas without trusting stale caches or unsupported expressions', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>3</v></c><c r="B1"><v>50</v></c><c r="C1"><f>A1*B1</f><v>999</v></c><c r="D1"><f>(C1+5)/5</f></c><c r="E1"><f>SUM(A1:B1)</f><v>53</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>4</t></is></c><c r="B2"><f>A2*2</f><v>8</v></c><c r="C2"><f>D2+1</f></c><c r="D2"><f>C2+1</f></c><c r="E2"><f>1/0</f></c></row></sheetData></worksheet>`
    );
    expect(engine.inspect(source).metadata).toMatchObject({
      sheets: [
        {
          cells: [
            { cell: 'A1', value: '3' },
            { cell: 'B1', value: '50' },
            { cell: 'C1', value: '150', rawValue: '999', calculation: 'calculated' },
            { cell: 'D1', value: '31', calculation: 'calculated' },
            { cell: 'E1', value: '53', calculation: 'calculated' },
            { cell: 'A2', value: '4' },
            // Text in scalar arithmetic and division by zero are computed
            // failures now: typed Excel error values, not deferrals.
            { cell: 'B2', value: '#VALUE!', kind: 'error', calculation: 'calculated' },
            { cell: 'C2', calculation: 'deferred' },
            { cell: 'D2', calculation: 'deferred' },
            { cell: 'E2', value: '#DIV/0!', kind: 'error', calculation: 'calculated' }
          ]
        }
      ]
    });
    const edited = engine.apply(source, [
      { type: 'setTableCell', sheetId: 's5', cell: 'A1', number: 4 }
    ]);
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml).toContain('<f>A1*B1</f><v>200</v>');
    expect(xml).toContain('<f>(C1+5)/5</f><v>41</v>');
    expect(xml).toContain('<f>SUM(A1:B1)</f><v>54</v>');
    const cells = (
      edited.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>
    )[0]!.cells;
    expect(cells.find((cell) => cell['cell'] === 'C1')).toMatchObject({
      value: '200',
      rawValue: '200',
      calculation: 'calculated'
    });
  });

  test('sums ranges and nested numeric arguments without trusting unsupported or cyclic inputs', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1" t="inlineStr"><is><t>99</t></is></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><v>#VALUE!</v></c></row><row r="2"><c r="A2"><v>5</v></c></row><row r="3"><c r="A3"><v>3</v></c></row></sheetData></worksheet>`
    );
    const formulas = [
      ['F1', 'SUM($A$1:$A$3)', '10'],
      ['F2', 'sum(A1:C3, SUM(1,2), A1*2)', '17'],
      ['F3', 'SUM(B1,C1,A4)', '0'],
      ['F4', 'SUM(D1)', '#VALUE!'],
      ['F5', 'SUM(F5)'],
      ['F6', 'SUM(A1:A5001)'],
      ['F7', 'SUM(Data!A1)'],
      ['F8', 'SUM(AVERAGE(A1:A3))', '3.33333333333333'],
      ['F9', 'SUM(A1,)'],
      ['F10', 'SUM()'],
      ['F11', 'SUM(A1:A3)+SUM(2,3)', '15']
    ];
    const saved = engine.apply(
      source,
      formulas.map(([cell, formula]) => ({
        type: 'setCellFormula',
        sheetId: 's5',
        cell,
        formula
      }))
    );
    const cells = (saved.metadata['sheets'] as Array<{ cells: Array<Record<string, unknown>> }>)[0]!
      .cells;
    for (const [address, formula, value] of formulas) {
      expect(cells.find((cell) => cell['cell'] === address)).toMatchObject({
        formula,
        calculation: value === undefined ? 'deferred' : 'calculated',
        ...(value === undefined ? {} : { value, rawValue: value })
      });
    }
  });

  test('reports structure operations from the same constraints enforced by writes', () => {
    const engine = new XlsxFormatEngine();
    const created = engine.create('Session workbook').document;
    expect(engine.inspect(created).metadata).toMatchObject({ sheetStructureEditable: true });
    const renamed = engine.apply(created, [
      { type: 'renameSheet', sheetId: 's1', name: '验证数据' }
    ]);
    expect(renamed.metadata).toMatchObject({
      sheetStructureEditable: true,
      sheets: [{ name: '验证数据' }]
    });
    const withFormula = engine.apply(renamed.document, [
      { type: 'setCellFormula', sheetId: 's1', cell: 'B5', formula: 'SUM(B2:B4)' }
    ]);
    expect(withFormula.metadata).toMatchObject({
      sheetStructureEditable: false,
      sheetStructureConstraint: 'formula_references'
    });
    expect(() =>
      engine.apply(withFormula.document, [{ type: 'renameSheet', sheetId: 's1', name: 'Other' }])
    ).toThrow();
  });

  test('rejects invalid worksheet targets and keeps sparse sheets read-only', () => {
    const engine = new XlsxFormatEngine();
    const content = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="100001"><c r="A100001"><v>7</v></c></row></sheetData></worksheet>`
    );
    expect(engine.inspect(content).metadata).toMatchObject({
      sheets: [
        {
          readOnlyCode: 'sparse_range_exceeded',
          editable: false,
          truncated: false,
          cells: [expect.objectContaining({ cell: 'A100001' })]
        }
      ]
    });
    expect(() => engine.inspect(content, { sheetId: 's5', cell: 'A100001' })).toThrow(
      /Sparse worksheet/
    );
    expect(() => engine.inspect(content, { sheetId: 's99' })).toThrow(/not found/);
    expect(() => engine.inspect(content, { sheetId: 's5', rowStart: 0 })).toThrow(/window/);
  });

  test('rejects worksheet relationships that escape the package', () => {
    const content = zipFromParts({
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Unsafe" sheetId="1" r:id="rId1"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="../../outside.xml"/></Relationships>`
      )
    });
    expect(() => new XlsxFormatEngine().inspect(content)).toThrow(/escapes its package/);
  });

  test('edits simple cells and formulas while preserving styles and unknown ZIP records', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture();
    const edited = engine.apply(original, [
      { type: 'setTableCell', sheetId: 's5', cell: 'C1', value: 'Updated' },
      { type: 'setTableCell', sheetId: 's5', cell: 'B2', number: 4 },
      { type: 'setCellFormula', sheetId: 's5', cell: 'D2', formula: 'B2*2' }
    ]);
    expect(edited.metadata).toMatchObject({
      sheets: [
        {
          cells: [
            { cell: 'A1', value: 'Hello' },
            { cell: 'B1', value: '3', rawValue: '3', formula: 'A2+1', calculation: 'calculated' },
            { cell: 'C1', value: 'Updated', format: { bold: true, fontName: 'Arial' } },
            { cell: 'A2', value: '2' },
            { cell: 'B2', value: '4' },
            { cell: 'D2', value: '8', rawValue: '8', formula: 'B2*2', calculation: 'calculated' }
          ]
        }
      ]
    });
    const sheetXml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(sheetXml).toContain('r="C1" s="1"');
    expect(sheetXml).toContain('<f>B2*2</f>');
    expect(sheetXml).toContain('<f>A2+1</f><v>3</v>');
    expect(sheetXml).toContain('<f>B2*2</f><v>8</v>');
    expect(
      new TextDecoder().decode(new OoxmlPackage(edited.document).part('xl/workbook.xml'))
    ).toContain('calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"');
    const priorUnknown = parseZip(original).entries.find(
      (entry) => entry.name === 'custom/unknown.bin'
    );
    const laterUnknown = parseZip(edited.document).entries.find(
      (entry) => entry.name === 'custom/unknown.bin'
    );
    expect(laterUnknown?.localRecord).toEqual(priorUnknown?.localRecord);
  });

  test('edits column widths and row heights without changing neighboring dimensions', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(
      `<worksheet xmlns="${SHEET}"><sheetFormatPr defaultColWidth="9" defaultRowHeight="17"/><cols><col min="1" max="3" width="12" hidden="1"/></cols><sheetData><row r="1" spans="1:3"><c r="A1"><v>7</v></c></row><row r="4"><c r="A4"><v>8</v></c></row></sheetData></worksheet>`
    );
    const edited = engine.apply(original, [
      { type: 'setColumnWidth', sheetId: 's5', column: 'B', width: 24 },
      { type: 'setColumnWidth', sheetId: 's5', column: 'D', width: 30 },
      { type: 'setRowHeight', sheetId: 's5', row: 1, height: 28 },
      { type: 'setRowHeight', sheetId: 's5', row: 3, height: 21 }
    ]);
    const inspected = engine.inspect(edited.document, {
      sheetId: 's5',
      rowStart: 1,
      rowCount: 4,
      columnStart: 1,
      columnCount: 5
    });
    expect(inspected.metadata).toMatchObject({
      sheets: [
        {
          columnWidths: { A: 12, B: 24, C: 12, D: 30, E: 9 },
          rowHeights: { 1: 28, 2: 17, 3: 21, 4: 17 },
          cells: [
            { cell: 'A1', value: '7' },
            { cell: 'A4', value: '8' }
          ]
        }
      ]
    });
    const sheetXml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(sheetXml).toContain('min="1" max="1" width="12" hidden="1"');
    expect(sheetXml).toContain('min="2" max="2" width="24" hidden="1" customWidth="1"');
    expect(sheetXml).toContain('r="1" spans="1:3" ht="28" customHeight="1"');
    expect(sheetXml).toContain('r="3" ht="21" customHeight="1"');
    expect(
      parseZip(edited.document).entries.find((entry) => entry.name === 'custom/unknown.bin')
        ?.localRecord
    ).toEqual(
      parseZip(original).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
  });

  test('handles empty dimension containers and rejects invalid sizes or overlapping ranges', () => {
    const engine = new XlsxFormatEngine();
    const empty = fixture(`<worksheet xmlns="${SHEET}"><cols/><sheetData/></worksheet>`);
    const edited = engine.apply(empty, [
      { type: 'setColumnWidth', sheetId: 's5', column: 'A', width: 0 },
      { type: 'setRowHeight', sheetId: 's5', row: 1, height: 0 }
    ]);
    expect(engine.inspect(edited.document).metadata).toMatchObject({
      sheets: [{ columnWidths: { A: 0 }, rowHeights: { 1: 0 } }]
    });
    expect(() =>
      engine.apply(empty, [{ type: 'setColumnWidth', sheetId: 's5', column: 'XFE', width: 20 }])
    ).toThrow(/column width/);
    expect(() =>
      engine.apply(empty, [{ type: 'setRowHeight', sheetId: 's5', row: 1, height: 410 }])
    ).toThrow(/row height/);
    const overlap = fixture(
      `<worksheet xmlns="${SHEET}"><cols><col min="1" max="3"/><col min="3" max="4"/></cols><sheetData/></worksheet>`
    );
    expect(() => engine.inspect(overlap)).toThrow(/column range/);
  });

  test('merges, unmerges and freezes through the original sheet-tool command shapes', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture();
    const merged = engine.apply(original, [
      { type: 'mergeCells', sheetId: 's5', range: 'A3:B3' },
      { type: 'freezePanes', sheetId: 's5', frozenRows: 2, frozenColumns: 1 }
    ]);
    expect(merged.metadata).toMatchObject({
      sheets: [{ mergedCells: ['D1:E1', 'A3:B3'], frozenRows: 2, frozenColumns: 1 }]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(merged.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml).toContain('count="2"');
    expect(xml).toContain('ref="A3:B3"');
    expect(xml).toContain('topLeftCell="B3"');
    expect(xml).toContain('activePane="bottomRight"');
    expect(xml).toContain('<f>A2+1</f><v>3</v>');
    const restored = engine.apply(merged.document, [
      { type: 'unmergeCells', sheetId: 's5', range: 'A3:B3' },
      { type: 'freezePanes', sheetId: 's5', frozenRows: 0, frozenColumns: 0 }
    ]);
    expect(restored.metadata).toMatchObject({
      sheets: [{ mergedCells: ['D1:E1'], frozenRows: 0, frozenColumns: 0 }]
    });
    expect(
      parseZip(restored.document).entries.find((entry) => entry.name === 'custom/unknown.bin')
        ?.localRecord
    ).toEqual(
      parseZip(original).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
  });

  test('refuses overlapping or destructive merges and complex pane structures', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture();
    expect(() =>
      engine.apply(original, [{ type: 'mergeCells', sheetId: 's5', range: 'A1:B1' }])
    ).toThrow(/overwrite cell content/);
    expect(() =>
      engine.apply(original, [{ type: 'mergeCells', sheetId: 's5', range: 'E1:F1' }])
    ).toThrow(/overlaps/);
    expect(() =>
      engine.apply(original, [{ type: 'unmergeCells', sheetId: 's5', range: 'D1:D1' }])
    ).toThrow(/overlaps/);
    expect(() =>
      engine.apply(original, [{ type: 'mergeCells', sheetId: 's5', range: 'A1:A5001' }])
    ).toThrow(/range/);
    const complex = fixture(
      `<worksheet xmlns="${SHEET}"><sheetViews><sheetView workbookViewId="0"><extLst/></sheetView></sheetViews><sheetData/></worksheet>`
    );
    expect(() =>
      engine.apply(complex, [
        { type: 'freezePanes', sheetId: 's5', frozenRows: 1, frozenColumns: 0 }
      ])
    ).toThrow(/unsupported content/);
  });

  test('inserts absent view and merge groups in worksheet schema order', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(
      `<worksheet xmlns="${SHEET}"><sheetFormatPr defaultRowHeight="16"/><sheetData/><autoFilter ref="A1:B2"/><conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>1</formula></cfRule></conditionalFormatting></worksheet>`
    );
    const edited = engine.apply(original, [
      { type: 'freezePanes', sheetId: 's5', frozenRows: 1, frozenColumns: 0 },
      { type: 'mergeCells', sheetId: 's5', range: 'A2:B2' }
    ]);
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml.indexOf('<sheetViews>')).toBeLessThan(xml.indexOf('<sheetFormatPr'));
    expect(xml.indexOf('<autoFilter')).toBeLessThan(xml.indexOf('<mergeCells'));
    expect(xml.indexOf('<mergeCells')).toBeLessThan(xml.indexOf('<conditionalFormatting'));
    expect(edited.metadata).toMatchObject({
      sheets: [{ frozenRows: 1, frozenColumns: 0, mergedCells: ['A2:B2'] }]
    });
  });

  test('enables and disables auto filters together with workbook-local filter names', () => {
    const engine = new XlsxFormatEngine();
    const original = new OoxmlPackage(fixture()).replace(
      'xl/workbook.xml',
      bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets><definedNames><definedName name="Other">Data!$A$1</definedName></definedNames></workbook>`
      )
    );
    const enabled = engine.apply(original, [
      { type: 'setAutoFilter', sheetId: 's5', range: 'A1:C20', enabled: true }
    ]);
    const enabledBook = new TextDecoder().decode(
      new OoxmlPackage(enabled.document).part('xl/workbook.xml')
    );
    const enabledSheet = new TextDecoder().decode(
      new OoxmlPackage(enabled.document).part('xl/worksheets/sheet9.xml')
    );
    expect(enabledSheet).toContain('<autoFilter ref="A1:C20"/>');
    expect(enabledBook).toContain('name="_xlnm._FilterDatabase" localSheetId="0" hidden="1"');
    expect(enabledBook).toContain("'Data'!$A$1:$C$20");
    expect(enabledBook).toContain('name="Other"');
    const disabled = engine.apply(enabled.document, [
      { type: 'setAutoFilter', sheetId: 's5', range: 'A1:C20', enabled: false }
    ]);
    const disabledBook = new TextDecoder().decode(
      new OoxmlPackage(disabled.document).part('xl/workbook.xml')
    );
    const disabledSheet = new TextDecoder().decode(
      new OoxmlPackage(disabled.document).part('xl/worksheets/sheet9.xml')
    );
    expect(disabledSheet).not.toContain('<autoFilter');
    expect(disabledBook).not.toContain('_xlnm._FilterDatabase');
    expect(disabledBook).toContain('name="Other"');
    expect(
      parseZip(disabled.document).entries.find((entry) => entry.name === 'custom/unknown.bin')
        ?.localRecord
    ).toEqual(
      parseZip(original).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
  });

  test('turns manual workbook calculation back on after a value edit', () => {
    const engine = new XlsxFormatEngine();
    const original = new OoxmlPackage(fixture()).replace(
      'xl/workbook.xml',
      bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets><calcPr calcId="191029" calcMode="manual"></calcPr></workbook>`
      )
    );
    const edited = engine.apply(original, [
      { type: 'setTableCell', sheetId: 's5', cell: 'A2', number: 4 }
    ]);
    const workbook = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/workbook.xml')
    );
    expect(workbook).toContain(
      '<calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>'
    );
  });

  test('applies a rectangular paste with nulls, booleans and optional formulas in one sheet rewrite', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture();
    const edited = engine.apply(original, [
      {
        type: 'setRangeValues',
        sheetId: 's5',
        range: 'A1:C2',
        parseFormulas: true,
        values: [
          ['Changed', null, true],
          [42, '=A2*2', false]
        ]
      }
    ]);
    expect(edited.metadata).toMatchObject({
      sheets: [
        {
          cells: [
            { cell: 'A1', value: 'Changed' },
            { cell: 'C1', value: 'TRUE', format: { bold: true, fontName: 'Arial' } },
            { cell: 'A2', value: '42' },
            { cell: 'B2', value: '84', rawValue: '84', formula: 'A2*2', calculation: 'calculated' },
            { cell: 'C2', value: 'FALSE' }
          ]
        }
      ]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml).toContain('<c r="B1"/>');
    expect(xml).toContain('<c r="C1" s="1" t="b"><v>1</v></c>');
    expect(xml).toContain('<f>A2*2</f>');
    expect(
      parseZip(edited.document).entries.find((entry) => entry.name === 'custom/unknown.bin')
        ?.localRecord
    ).toEqual(
      parseZip(original).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
    const literal = engine.apply(original, [
      { type: 'setRangeValues', sheetId: 's5', range: 'A2', values: [['=not a formula']] }
    ]);
    const literalCells = (literal.metadata['sheets'] as Array<{ cells: unknown[] }>)[0]?.cells;
    expect(literalCells).toContainEqual(
      expect.objectContaining({ cell: 'A2', value: '=not a formula', formula: '' })
    );
  });

  test('accepts a bounded 5000-cell paste and rejects ragged, unsafe or merged targets', () => {
    const engine = new XlsxFormatEngine();
    const empty = fixture(`<worksheet xmlns="${SHEET}"><sheetData/></worksheet>`);
    const values = Array.from({ length: 50 }, (_, row) =>
      Array.from({ length: 100 }, (_, column) => row * 100 + column)
    );
    const edited = engine.apply(empty, [
      { type: 'setRangeValues', sheetId: 's5', range: 'A1:CV50', values }
    ]);
    expect(engine.inspect(edited.document, { sheetId: 's5', cell: 'CV50' }).metadata).toMatchObject(
      {
        sheets: [{ rowCount: 50, columnCount: 100, cells: [{ cell: 'CV50', value: '4999' }] }]
      }
    );
    expect(() =>
      engine.apply(empty, [
        { type: 'setRangeValues', sheetId: 's5', range: 'A1:B2', values: [[1, 2], [3]] }
      ])
    ).toThrow(/range values/);
    expect(() =>
      engine.apply(empty, [
        { type: 'setRangeValues', sheetId: 's5', range: 'A1', values: [[{ invalid: true }]] }
      ])
    ).toThrow(/range values/);
    expect(() =>
      engine.apply(empty, [
        {
          type: 'setRangeValues',
          sheetId: 's5',
          range: 'A1',
          parseFormulas: true,
          values: [['= ']]
        }
      ])
    ).toThrow(/range values/);
    expect(() =>
      engine.apply(fixture(), [
        { type: 'setRangeValues', sheetId: 's5', range: 'D1:E1', values: [[1, 2]] }
      ])
    ).toThrow(/merged cell/);
  });

  test('preserves implicit cell coordinates when inserting into an existing row', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>1</v></c><c><v>2</v></c><c r="D1"><v>4</v></c></row></sheetData></worksheet>`
    );
    const edited = engine.apply(original, [
      { type: 'setRangeValues', sheetId: 's5', range: 'C1', values: [[3]] }
    ]);
    expect(edited.metadata).toMatchObject({
      sheets: [
        {
          cells: [
            { cell: 'A1', value: '1' },
            { cell: 'B1', value: '2' },
            { cell: 'C1', value: '3' },
            { cell: 'D1', value: '4' }
          ]
        }
      ]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(xml).toContain('<c r="B1"><v>2</v></c>');
  });

  test('does not silently replace an active filter criterion', () => {
    const engine = new XlsxFormatEngine();
    const content = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData/><autoFilter ref="A1:B2"><filterColumn colId="0"><filters><filter val="x"/></filters></filterColumn></autoFilter></worksheet>`
    );
    expect(() =>
      engine.apply(content, [
        { type: 'setAutoFilter', sheetId: 's5', range: 'A1:B2', enabled: true }
      ])
    ).toThrow(/criteria/);
    expect(() =>
      engine.apply(content, [
        { type: 'setAutoFilter', sheetId: 's5', range: 'A1:B2', enabled: 'true' }
      ])
    ).toThrow(/range/);
  });

  test('rejects invalid and protected cell edits before producing a revision', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture();
    expect(() =>
      engine.apply(original, [
        { type: 'setTableCell', sheetId: 's5', cell: 'XFE1', value: 'overflow' }
      ])
    ).toThrow(/cell target/);
    expect(() =>
      engine.apply(original, [{ type: 'setTableCell', sheetId: 's5', cell: 'A1', value: null }])
    ).toThrow(/cell value/);
    const protectedBook = fixture(
      `<worksheet xmlns="${SHEET}"><sheetProtection sheet="1"/><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
    );
    expect(() =>
      engine.apply(protectedBook, [{ type: 'setTableCell', sheetId: 's5', cell: 'A1', number: 2 }])
    ).toThrow(/read-only/);
    expect(() =>
      engine.apply(original, [
        {
          type: 'setConditionalFormat',
          sheetId: 's5',
          range: 'A1:B2',
          rule: 'red'
        }
      ])
    ).toThrow(/not implemented/);
  });
});

describe('XLSX worksheet structure edits', () => {
  const blank = `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>`;

  test('adds a worksheet with matching workbook, relationship and content type parts', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(blank);
    const result = engine.apply(original, [
      { type: 'addSheet', name: 'Budget & Plan' },
      { type: 'setTableCell', sheetId: 's6', cell: 'A1', number: 42 }
    ]);
    expect(result.metadata).toMatchObject({
      statistics: { sheets: 2 },
      sheets: [
        { sheetId: 's5', name: 'Data' },
        { sheetId: 's6', name: 'Budget & Plan', cells: [{ cell: 'A1', value: '42' }] }
      ]
    });
    const archive = new OoxmlPackage(result.document);
    const decode = (part: string): string => new TextDecoder().decode(archive.part(part));
    expect(decode('xl/workbook.xml')).toContain('name="Budget &amp; Plan" sheetId="6" r:id="rId1"');
    expect(decode('xl/_rels/workbook.xml.rels')).toContain('Id="rId1"');
    expect(decode('[Content_Types].xml')).toContain('PartName="/xl/worksheets/sheet1.xml"');
    expect(decode('xl/worksheets/sheet1.xml')).toContain('defaultRowHeight="16.8"');
    expect(decode('xl/worksheets/sheet9.xml')).toBe(blank);
    expect([...archive.part('custom/unknown.bin')]).toEqual([7, 8, 9]);
    const originalUnknown = parseZip(original).entries.find(
      (item) => item.name === 'custom/unknown.bin'
    );
    const updatedUnknown = parseZip(result.document).entries.find(
      (item) => item.name === 'custom/unknown.bin'
    );
    expect(updatedUnknown?.compressedData).toEqual(originalUnknown?.compressedData);
  });

  test('renames a worksheet and updates its local filter reference', () => {
    const engine = new XlsxFormatEngine();
    const filtered = engine.apply(fixture(blank), [
      { type: 'setAutoFilter', sheetId: 's5', range: 'A1:A2', enabled: true }
    ]);
    const result = engine.apply(filtered.document, [
      { type: 'renameSheet', sheetId: 's5', name: "Q1's Plan" }
    ]);
    expect(result.metadata).toMatchObject({ sheets: [{ sheetId: 's5', name: "Q1's Plan" }] });
    const archive = new OoxmlPackage(result.document);
    const workbook = new TextDecoder().decode(archive.part('xl/workbook.xml'));
    expect(workbook).toContain('name="Q1\'s Plan"');
    expect(workbook).toContain("'Q1''s Plan'!$A$1:$A$2");
    expect(archive.part('xl/worksheets/sheet9.xml')).toEqual(
      new OoxmlPackage(filtered.document).part('xl/worksheets/sheet9.xml')
    );
  });

  test('deletes a standalone worksheet and remaps workbook views and filter indexes', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(blank);
    const added = engine.apply(original, [{ type: 'addSheet', name: 'Keep' }]);
    const filtered = engine.apply(added.document, [
      { type: 'setAutoFilter', sheetId: 's6', range: 'A1:B2', enabled: true }
    ]);
    const archive = new OoxmlPackage(filtered.document);
    const workbook = new TextDecoder().decode(archive.part('xl/workbook.xml'));
    const withView = archive.replace(
      'xl/workbook.xml',
      bytes(
        workbook.replace(
          '<sheets>',
          '<bookViews><workbookView activeTab="1" firstSheet="1"/></bookViews><sheets>'
        )
      )
    );
    const result = engine.apply(withView, [{ type: 'deleteSheet', sheetId: 's5' }]);
    expect(result.metadata).toMatchObject({
      statistics: { sheets: 1 },
      sheets: [{ sheetId: 's6', name: 'Keep' }]
    });
    const updated = new OoxmlPackage(result.document);
    expect(updated.has('xl/worksheets/sheet9.xml')).toBe(false);
    expect(updated.has('xl/worksheets/sheet1.xml')).toBe(true);
    const updatedBook = new TextDecoder().decode(updated.part('xl/workbook.xml'));
    expect(updatedBook).toContain('activeTab="0" firstSheet="0"');
    expect(updatedBook).toContain('localSheetId="0"');
    expect(updatedBook).not.toContain('name="Data"');
    expect(new TextDecoder().decode(updated.part('xl/_rels/workbook.xml.rels'))).not.toContain(
      'rId8'
    );
    expect(new TextDecoder().decode(updated.part('[Content_Types].xml'))).not.toContain(
      '/xl/worksheets/sheet9.xml'
    );
    expect(
      parseZip(result.document).entries.find((entry) => entry.name === 'custom/unknown.bin')
        ?.localRecord
    ).toEqual(
      parseZip(original).entries.find((entry) => entry.name === 'custom/unknown.bin')?.localRecord
    );
  });

  test('deleting a filtered worksheet removes its local name but preserves other sheets', () => {
    const engine = new XlsxFormatEngine();
    const added = engine.apply(fixture(blank), [{ type: 'addSheet', name: 'Temporary' }]);
    const filtered = engine.apply(added.document, [
      { type: 'setAutoFilter', sheetId: 's6', range: 'A1:B2', enabled: true }
    ]);
    const result = engine.apply(filtered.document, [{ type: 'deleteSheet', sheetId: 's6' }]);
    expect(result.metadata).toMatchObject({ sheets: [{ sheetId: 's5', name: 'Data' }] });
    const archive = new OoxmlPackage(result.document);
    expect(new TextDecoder().decode(archive.part('xl/workbook.xml'))).not.toContain(
      '_xlnm._FilterDatabase'
    );
    expect(archive.has('xl/worksheets/sheet1.xml')).toBe(false);
  });

  test('rejects duplicate, invalid and reference-bearing structure edits', () => {
    const engine = new XlsxFormatEngine();
    const original = fixture(blank);
    expect(() => engine.apply(original, [{ type: 'addSheet', name: 'data' }])).toThrow(
      /already exists/
    );
    expect(() => engine.apply(original, [{ type: 'addSheet', name: 'Bad/Name' }])).toThrow(
      /invalid/
    );
    expect(() =>
      engine.apply(original, [{ type: 'renameSheet', sheetId: 's99', name: 'Other' }])
    ).toThrow(/not found/);
    expect(
      engine.apply(original, [{ type: 'renameSheet', sheetId: 's5', name: 'Data' }]).document
    ).toBe(original);
    expect(
      engine.apply(original, [{ type: 'renameSheet', sheetId: 's5', name: 'DATA' }]).metadata
    ).toMatchObject({ sheets: [{ name: 'DATA' }] });
    expect(engine.apply(fixture(), [{ type: 'addSheet', name: 'Other' }]).metadata).toMatchObject({
      statistics: { sheets: 2 }
    });
    expect(() =>
      engine.apply(fixture(), [{ type: 'renameSheet', sheetId: 's5', name: 'Other' }])
    ).toThrow(/formulas/);
    const protectedBook = fixture(
      `<worksheet xmlns="${SHEET}"><sheetProtection sheet="1"/><sheetData/></worksheet>`
    );
    expect(() =>
      engine.apply(protectedBook, [{ type: 'renameSheet', sheetId: 's5', name: 'Other' }])
    ).toThrow(/protected/);
    expect(() => engine.apply(original, [{ type: 'deleteSheet', sheetId: 's5' }])).toThrow(
      /visible worksheet/
    );
    const withHidden = new OoxmlPackage(
      engine.apply(original, [{ type: 'addSheet', name: 'Hidden' }]).document
    );
    const hiddenBook = new TextDecoder()
      .decode(withHidden.part('xl/workbook.xml'))
      .replace('name="Hidden" sheetId="6"', 'name="Hidden" sheetId="6" state="hidden"');
    expect(() =>
      engine.apply(withHidden.replace('xl/workbook.xml', bytes(hiddenBook)), [
        { type: 'deleteSheet', sheetId: 's5' }
      ])
    ).toThrow(/visible worksheet/);
    expect(() => engine.apply(original, [{ type: 'deleteSheet', sheetId: 's99' }])).toThrow(
      /not found/
    );
    expect(() => engine.apply(fixture(), [{ type: 'deleteSheet', sheetId: 's5' }])).toThrow(
      /formulas/
    );
    const related = new OoxmlPackage(
      engine.apply(original, [{ type: 'addSheet', name: 'Related' }]).document
    ).replaceParts({
      'xl/worksheets/_rels/sheet1.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`)
    });
    expect(() => engine.apply(related, [{ type: 'deleteSheet', sheetId: 's6' }])).toThrow(
      /related parts/
    );
    const sharedPart = new OoxmlPackage(
      engine.apply(original, [{ type: 'addSheet', name: 'Shared' }]).document
    ).replace(
      'xl/workbook.xml',
      bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/><sheet name="Shared" sheetId="6" r:id="rId8"/></sheets></workbook>`
      )
    );
    expect(() => engine.apply(sharedPart, [{ type: 'deleteSheet', sheetId: 's6' }])).toThrow(
      /shared/
    );
  });
});

describe('XLSX cell and range styling', () => {
  const cellOf = (
    result: { metadata: { sheets: Array<{ cells: Array<{ cell: string; format?: unknown }> }> } },
    reference: string
  ): { cell: string; value?: string; formula?: string; format?: Record<string, unknown> } => {
    const cell = result.metadata.sheets[0]!.cells.find((item) => item.cell === reference);
    expect(cell).toBeDefined();
    return cell as { cell: string; format?: Record<string, unknown> };
  };
  const partOf = (document: Uint8Array, name: string): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part(name));
  const xfCount = (document: Uint8Array): number =>
    (partOf(document, 'xl/styles.xml').match(/<xf /g) ?? []).length;

  test('merges patches onto current styles, dedups entries and styles range gaps', () => {
    const engine = new XlsxFormatEngine();
    // A1 is unstyled (font 0 Calibri, xf 0): bold + the existing solid fill + builtin 0.00.
    const first = engine.apply(fixture(), [
      {
        type: 'setCellStyle',
        sheetId: 's5',
        cell: 'A1',
        style: { bold: true, fillColor: '#eef3fa', numberFormat: '0.00' }
      }
    ]);
    expect(cellOf(first, 'A1')).toMatchObject({
      value: 'Hello',
      format: { bold: true, fontName: 'Calibri', fillColor: '#EEF3FA', numberFormatId: 2 }
    });
    expect(partOf(first.document, 'xl/styles.xml')).toContain(
      '<font><b/><name val="Calibri"/></font>'
    );
    expect(partOf(first.document, 'xl/worksheets/sheet9.xml')).toContain('<c r="A1" t="s" s="2">');

    // Range B1:C2: border + alignment on existing cells (formula survives) and
    // the B2/C2 gaps; C1 keeps its whole modeled style and gains the patch.
    const second = engine.apply(first.document, [
      {
        type: 'setRangeStyle',
        sheetId: 's5',
        range: 'B1:C2',
        style: { border: 'thin', align: 'center', vertical: 'center', wrapText: true }
      }
    ]);
    expect(cellOf(second, 'B1')).toMatchObject({
      formula: 'A2+1',
      format: {
        border: 'thin',
        align: 'center',
        vertical: 'center',
        wrapText: true,
        fontName: 'Calibri'
      }
    });
    expect(cellOf(second, 'C1')).toMatchObject({
      value: 'Inline',
      format: {
        bold: true,
        italic: true,
        fontSizePt: 12,
        fontName: 'Arial',
        textColor: '#336699',
        fillColor: '#EEF3FA',
        numberFormat: '0.00',
        align: 'center',
        vertical: 'center',
        wrapText: true,
        border: 'thin'
      }
    });
    expect(cellOf(second, 'C2')).toMatchObject({
      format: { border: 'thin', align: 'center', vertical: 'center', wrapText: true }
    });
    const sheetXml = partOf(second.document, 'xl/worksheets/sheet9.xml');
    expect(sheetXml).toContain('<f>A2+1</f><v>3</v>');
    expect(sheetXml).toMatch(/<c r="B2" s="\d+"\/>/);
    expect(sheetXml).toMatch(/<c r="C2" s="\d+"\/>/);
    const xfs = xfCount(second.document);
    expect(xfs).toBeGreaterThan(2);

    // Re-applying the same patch and styling a fresh gap cell reuse entries.
    const third = engine.apply(second.document, [
      {
        type: 'setRangeStyle',
        sheetId: 's5',
        range: 'B1:C2',
        style: { border: 'thin', align: 'center', vertical: 'center', wrapText: true }
      },
      {
        type: 'setCellStyle',
        sheetId: 's5',
        cell: 'D1',
        style: { border: 'thin', align: 'center', vertical: 'center', wrapText: true }
      }
    ]);
    expect(xfCount(third.document)).toBe(xfs);
    expect(cellOf(third, 'D1')).toMatchObject({
      format: { border: 'thin', align: 'center', vertical: 'center', wrapText: true }
    });
    // A1's style from the first edit is untouched by later range edits.
    expect(cellOf(third, 'A1')).toMatchObject({
      value: 'Hello',
      format: { bold: true, fillColor: '#EEF3FA', numberFormatId: 2 }
    });
  });

  test('clears properties with null and preserves an unmodeled fill by its id', () => {
    const engine = new XlsxFormatEngine();
    const cleared = engine.apply(fixture(), [
      {
        type: 'setCellStyle',
        sheetId: 's5',
        cell: 'C1',
        style: { bold: true, fillColor: '#0000FF' }
      },
      { type: 'setCellStyle', sheetId: 's5', cell: 'C1', style: { bold: null, fillColor: null } }
    ]);
    expect(cellOf(cleared, 'C1')).toMatchObject({
      value: 'Inline',
      format: {
        italic: true,
        fontSizePt: 12,
        fontName: 'Arial',
        textColor: '#336699',
        numberFormat: '0.00',
        align: 'center',
        wrapText: true
      }
    });
    expect(cellOf(cleared, 'C1')!.format).not.toHaveProperty('bold');
    expect(cellOf(cleared, 'C1')!.format).not.toHaveProperty('fillColor');

    // A lightDown fill cannot be modeled; a font patch must keep it by id.
    const patterned = zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
      ),
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId8" Type="${REL}/worksheet" Target="worksheets/sheet9.xml"/></Relationships>`
      ),
      'xl/worksheets/sheet9.xml': bytes(
        `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1" s="2"><v>9</v></c></row></sheetData></worksheet>`
      ),
      'xl/styles.xml': bytes(
        `<styleSheet xmlns="${SHEET}"><fonts count="1"><font><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="lightDown"><fgColor rgb="FFAAAAAA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellXfs count="3"><xf fontId="0" fillId="0" borderId="0" numFmtId="0"/><xf fontId="0" fillId="1" borderId="0" numFmtId="0"/><xf fontId="0" fillId="2" borderId="0" numFmtId="0"/></cellXfs></styleSheet>`
      )
    });
    const kept = engine.apply(patterned, [
      { type: 'setCellStyle', sheetId: 's5', cell: 'A1', style: { bold: true } }
    ]);
    const stylesXml = partOf(kept.document, 'xl/styles.xml');
    expect(stylesXml).toContain('patternType="lightDown"');
    expect(stylesXml).toMatch(/<xf numFmtId="0" fontId="\d+" fillId="2" borderId="0"/);
    expect(cellOf(kept, 'A1')).toMatchObject({ value: '9', format: { bold: true } });
  });

  test('registers custom number formats as the first styleSheet child and reuses them', () => {
    const engine = new XlsxFormatEngine();
    const created = engine.create('样式工作簿');
    const styled = engine.apply(created.document, [
      { type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 0.25 },
      { type: 'setCellStyle', sheetId: 's1', cell: 'B2', style: { numberFormat: '¥#,##0.00' } }
    ]);
    expect(cellOf(styled, 'B2')).toMatchObject({
      value: '0.25',
      format: { numberFormat: '¥#,##0.00' }
    });
    const stylesXml = partOf(styled.document, 'xl/styles.xml');
    expect(stylesXml.indexOf('<numFmts')).toBeGreaterThanOrEqual(0);
    expect(stylesXml.indexOf('<numFmts')).toBeLessThan(stylesXml.indexOf('<fonts'));
    expect(stylesXml).toContain('<numFmt numFmtId="164" formatCode="¥#,##0.00"/>');
    expect((stylesXml.match(/formatCode="¥#,##0.00"/g) ?? []).length).toBe(1);

    const reused = engine.apply(styled.document, [
      { type: 'setCellStyle', sheetId: 's1', cell: 'C3', style: { numberFormat: '¥#,##0.00' } }
    ]);
    expect(cellOf(reused, 'C3')).toMatchObject({ format: { numberFormat: '¥#,##0.00' } });
    expect(
      (partOf(reused.document, 'xl/styles.xml').match(/formatCode="¥#,##0.00"/g) ?? []).length
    ).toBe(1);
    expect(engine.inspect(reused.document).metadata).toMatchObject(reused.metadata);
  });

  test('rejects invalid patches, unsupported structures and oversized batches', () => {
    const engine = new XlsxFormatEngine();
    for (const style of [
      { fontSizePt: 0 },
      { fontSizePt: 410 },
      { textColor: '#12345' },
      { textColor: 'red' },
      { border: 'thick' },
      { align: 'middle' },
      { vertical: 'baseline' },
      { numberFormat: '' },
      { numberFormat: 'x'.repeat(128) },
      { fontName: 'x'.repeat(32) },
      { bold: 'yes' },
      { unknown: true }
    ])
      expect(() =>
        engine.apply(fixture(), [{ type: 'setCellStyle', sheetId: 's5', cell: 'A1', style }])
      ).toThrow(/style target or patch is invalid/);

    // No styles part: styling refuses rather than inventing a style table.
    const noStyles = zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
      ),
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId8" Type="${REL}/worksheet" Target="worksheets/sheet9.xml"/></Relationships>`
      ),
      'xl/worksheets/sheet9.xml': bytes(
        `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
      )
    });
    expect(() =>
      engine.apply(noStyles, [
        { type: 'setCellStyle', sheetId: 's5', cell: 'A1', style: { bold: true } }
      ])
    ).toThrow(/no style table/);

    // Cell metadata outside the writable set is refused, not dropped.
    const metadata = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1" cm="1"><v>1</v></c></row></sheetData></worksheet>`
    );
    expect(() =>
      engine.apply(metadata, [
        { type: 'setCellStyle', sheetId: 's5', cell: 'A1', style: { bold: true } }
      ])
    ).toThrow(/unsupported metadata/);

    // Cumulative batch cap: 30 wide single-row ranges exceed 20 000 cells.
    const wide = Array.from({ length: 30 }, () => ({
      type: 'setRangeStyle' as const,
      sheetId: 's5',
      range: 'A1:ZZ1',
      style: { bold: true }
    }));
    expect(() => engine.apply(fixture(), wide)).toThrow(/exceeds the cell limit/);
  });
});

describe('XLSX range sorting', () => {
  const cellAt = (
    result: { metadata: { sheets: Array<{ cells: Array<{ cell: string; value?: string }> }> } },
    reference: string
  ): { cell: string; value?: string; formula?: string } => {
    const cell = result.metadata.sheets[0]!.cells.find((item) => item.cell === reference);
    return cell ?? { cell: reference, value: '' };
  };
  const partOf = (document: Uint8Array, name: string): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part(name));
  const roster = (): Uint8Array =>
    fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>名字</t></is></c><c r="B1" t="inlineStr"><is><t>数量</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>乙</t></is></c><c r="B2"><v>3</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>甲</t></is></c><c r="B3"><v>1</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>丙</t></is></c><c r="B4"><v>2</v></c></row>' +
        '</sheetData></worksheet>'
    );

  test('sorts rows by the key column with a fixed header and is idempotent', () => {
    const engine = new XlsxFormatEngine();
    const sorted = engine.apply(roster(), [
      { type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 2, header: true }
    ]);
    expect(cellAt(sorted, 'A1')).toMatchObject({ value: '名字' });
    expect(cellAt(sorted, 'B2')).toMatchObject({ value: '1' });
    expect(cellAt(sorted, 'A2')).toMatchObject({ value: '甲' });
    expect(cellAt(sorted, 'B3')).toMatchObject({ value: '2' });
    expect(cellAt(sorted, 'A3')).toMatchObject({ value: '丙' });
    expect(cellAt(sorted, 'B4')).toMatchObject({ value: '3' });
    expect(cellAt(sorted, 'A4')).toMatchObject({ value: '乙' });
    // Whole rows travel together: the name lands on the same row as its count.
    const sheetXml = partOf(sorted.document, 'xl/worksheets/sheet9.xml');
    expect(sheetXml).toContain(
      '<row r="2"><c r="A2" t="inlineStr"><is><t>甲</t></is></c><c r="B2"><v>1</v></c></row>'
    );
    // Re-sorting a sorted range is a no-op, byte for byte.
    const again = engine.apply(sorted.document, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 2, header: true }
    ]);
    expect(Buffer.from(again.document).equals(Buffer.from(sorted.document))).toBe(true);

    const descending = engine.apply(roster(), [
      {
        type: 'sortRange',
        sheetId: 's5',
        range: 'A1:B4',
        sortColumn: 2,
        header: true,
        descending: true
      }
    ]);
    expect(cellAt(descending, 'B2')).toMatchObject({ value: '3' });
    expect(cellAt(descending, 'A2')).toMatchObject({ value: '乙' });
    expect(cellAt(descending, 'B4')).toMatchObject({ value: '1' });
    expect(cellAt(descending, 'A4')).toMatchObject({ value: '甲' });
  });

  test('expands to the contiguous region and leaves distant columns anchored', () => {
    const engine = new XlsxFormatEngine();
    const sparse = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1"><v>3</v></c><c r="B1" t="inlineStr"><is><t>乙</t></is></c><c r="G1" t="inlineStr"><is><t>g3</t></is></c></row>' +
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2" t="inlineStr"><is><t>甲</t></is></c><c r="G2" t="inlineStr"><is><t>g1</t></is></c></row>' +
        '<row r="3"><c r="A3"><v>2</v></c><c r="B3" t="inlineStr"><is><t>丙</t></is></c><c r="G3" t="inlineStr"><is><t>g2</t></is></c></row>' +
        '</sheetData></worksheet>'
    );
    // The caller only named the key column; the contiguous B column follows
    // the sort so row relationships stay whole, while the isolated G column
    // keeps its original rows.
    const sorted = engine.apply(sparse, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:A3', sortColumn: 1 }
    ]);
    expect(cellAt(sorted, 'A1')).toMatchObject({ value: '1' });
    expect(cellAt(sorted, 'B1')).toMatchObject({ value: '甲' });
    expect(cellAt(sorted, 'A3')).toMatchObject({ value: '3' });
    expect(cellAt(sorted, 'B3')).toMatchObject({ value: '乙' });
    expect(cellAt(sorted, 'G1')).toMatchObject({ value: 'g3' });
    expect(cellAt(sorted, 'G2')).toMatchObject({ value: 'g1' });
    expect(cellAt(sorted, 'G3')).toMatchObject({ value: 'g2' });
    // Row shells (heights, styles) stay with their position; cells carry
    // their own s attribute through the move.
  });

  test('orders mixed types with numbers first and blanks always last', () => {
    const engine = new XlsxFormatEngine();
    const mixed = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1"><v>2</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>文本</t></is></c></row>' +
        '<row r="3"><c r="A3"><v>1</v></c></row>' +
        '</sheetData></worksheet>'
    );
    const asc = engine.apply(mixed, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:A4', sortColumn: 1 }
    ]);
    expect(cellAt(asc, 'A1')).toMatchObject({ value: '1' });
    expect(cellAt(asc, 'A2')).toMatchObject({ value: '2' });
    expect(cellAt(asc, 'A3')).toMatchObject({ value: '文本' });
    expect(cellAt(asc, 'A4')).toMatchObject({ value: '' });
    const desc = engine.apply(mixed, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:A4', sortColumn: 1, descending: true }
    ]);
    expect(cellAt(desc, 'A1')).toMatchObject({ value: '文本' });
    expect(cellAt(desc, 'A2')).toMatchObject({ value: '2' });
    expect(cellAt(desc, 'A3')).toMatchObject({ value: '1' });
    expect(cellAt(desc, 'A4')).toMatchObject({ value: '' });
    // A virtual row (never present in the XML) receiving travelling cells
    // gets a fresh row shell; a row whose cells all moved away is emptied.
    const gapped = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1"><v>9</v></c></row>' +
        '<row r="3"><c r="A3"><v>1</v></c></row>' +
        '</sheetData></worksheet>'
    );
    const filled = engine.apply(gapped, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:A3', sortColumn: 1 }
    ]);
    expect(cellAt(filled, 'A1')).toMatchObject({ value: '1' });
    expect(cellAt(filled, 'A2')).toMatchObject({ value: '9' });
    expect(cellAt(filled, 'A3')).toMatchObject({ value: '' });
    expect(partOf(filled.document, 'xl/worksheets/sheet9.xml')).toContain('<row r="2">');
  });

  test('moves formulas and cell styles with their rows and refreshes caches', () => {
    const engine = new XlsxFormatEngine();
    const styled = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1"><v>3</v></c><c r="B1" s="1"><f>A1*2</f><v>6</v></c></row>' +
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><f>A2*2</f><v>2</v></c></row>' +
        '</sheetData></worksheet>'
    );
    const sorted = engine.apply(styled, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:B2', sortColumn: 1 }
    ]);
    expect(cellAt(sorted, 'A1')).toMatchObject({ value: '1' });
    // Formula text moves verbatim (a relative reference is reinterpreted
    // from the new position, like a spreadsheet sort) and the cache is
    // recalculated against that arrangement: B1 now reads A2*2 where
    // A2 holds 3, so the refreshed cache is 6.
    expect(cellAt(sorted, 'B1')).toMatchObject({ formula: 'A2*2', value: '6' });
    expect(cellAt(sorted, 'B2')).toMatchObject({ formula: 'A1*2', value: '2' });
    expect(partOf(sorted.document, 'xl/worksheets/sheet9.xml')).toContain('<c r="B2" s="1">');
  });

  test('rejects merges, anchored content, invalid targets and oversized ranges', () => {
    const engine = new XlsxFormatEngine();
    // The default fixture merges D1:E1; any region reaching column D refuses.
    expect(() =>
      engine.apply(fixture(), [{ type: 'sortRange', sheetId: 's5', range: 'D1:E2', sortColumn: 1 }])
    ).toThrow(/overlaps an existing merged cell/);
    // Position-anchored content (a data validation) cannot follow a sort.
    const anchored = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>2</v></c></row><row r="2"><c r="A2"><v>1</v></c></row></sheetData><dataValidations><dataValidation/></dataValidations></worksheet>`
    );
    expect(() =>
      engine.apply(anchored, [{ type: 'sortRange', sheetId: 's5', range: 'A1:A2', sortColumn: 1 }])
    ).toThrow(/position-anchored content/);
    // sortColumn must address a column inside the range.
    expect(() =>
      engine.apply(roster(), [{ type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 3 }])
    ).toThrow(/sort target is invalid/);
    expect(() =>
      engine.apply(roster(), [
        {
          type: 'sortRange',
          sheetId: 's5',
          range: 'A1:B4',
          sortColumn: 1,
          descending: 'yes'
        } as unknown as { type: 'sortRange'; sheetId: string; range: string; sortColumn: number }
      ])
    ).toThrow(/sort target is invalid/);
    expect(() =>
      engine.apply(roster(), [
        { type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 1, reverse: true } as never
      ])
    ).toThrow(/sort target is invalid/);
    // Cumulative batch cap: five full-height single-column sorts exceed
    // 20 000 cells (a single range is itself capped at 5 000 by bounds).
    const tall = Array.from({ length: 5 }, () => ({
      type: 'sortRange' as const,
      sheetId: 's5',
      range: 'A1:A5000',
      sortColumn: 1
    }));
    expect(() => engine.apply(fixture(), tall)).toThrow(/exceeds the cell limit/);
    // Cell metadata outside the movable set is refused, not dropped.
    const metadata = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1" cm="1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row></sheetData></worksheet>`
    );
    expect(() =>
      engine.apply(metadata, [{ type: 'sortRange', sheetId: 's5', range: 'A1:A2', sortColumn: 1 }])
    ).toThrow(/unsupported metadata/);
    // A header-only range has nothing to reorder and stays byte-identical.
    const unchanged = engine.apply(roster(), [
      { type: 'sortRange', sheetId: 's5', range: 'A1:B1', sortColumn: 2, header: true }
    ]);
    expect(Buffer.from(unchanged.document).equals(Buffer.from(roster()))).toBe(true);
  });
});

describe('XLSX value filtering', () => {
  const cellAt = (
    result: { metadata: { sheets: Array<{ cells: Array<{ cell: string; value?: string }> }> } },
    reference: string
  ): { cell: string; value?: string } => {
    const cell = result.metadata.sheets[0]!.cells.find((item) => item.cell === reference);
    return cell ?? { cell: reference, value: '' };
  };
  const partOf = (document: Uint8Array, name: string): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part(name));
  const roster = (): Uint8Array =>
    fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>名字</t></is></c><c r="B1" t="inlineStr"><is><t>数量</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>乙</t></is></c><c r="B2"><v>3</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>甲</t></is></c><c r="B3"><v>1</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>丙</t></is></c><c r="B4"><v>2</v></c></row>' +
        '</sheetData></worksheet>'
    );

  test('hides non-matching rows without rewriting cells and reports the active filter', () => {
    const engine = new XlsxFormatEngine();
    const filtered = engine.apply(roster(), [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: ['甲'] }
    ]);
    expect(filtered.metadata.sheets[0]).toMatchObject({
      hiddenRows: [2, 4],
      filter: { range: 'A1:B4', column: 1, values: ['甲'] }
    });
    // Hidden rows keep every cell byte: hiding is separate from the write range.
    expect(cellAt(filtered, 'A2')).toMatchObject({ value: '乙' });
    expect(cellAt(filtered, 'B4')).toMatchObject({ value: '2' });
    const sheetXml = partOf(filtered.document, 'xl/worksheets/sheet9.xml');
    expect(sheetXml).toContain(
      '<autoFilter ref="A1:B4"><filterColumn colId="0"><filters><filter val="甲"/></filters></filterColumn></autoFilter>'
    );
    expect(sheetXml).toContain('<row r="2" hidden="1">');
    expect(sheetXml).toContain('<row r="4" hidden="1">');
    expect(sheetXml).not.toContain('<row r="1" hidden');
    expect(sheetXml).not.toContain('<row r="3" hidden');
    // Materializing an auto filter also records the _FilterDatabase name.
    expect(partOf(filtered.document, 'xl/workbook.xml')).toContain('_xlnm._FilterDatabase');
    // Re-applying the same filter changes nothing, byte for byte.
    const again = engine.apply(filtered.document, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: ['甲'] }
    ]);
    expect(Buffer.from(again.document).equals(Buffer.from(filtered.document))).toBe(true);
  });

  test('re-filters by another key or column and clearing restores every row', () => {
    const engine = new XlsxFormatEngine();
    const first = engine.apply(roster(), [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: ['甲'] }
    ]);
    const second = engine.apply(first.document, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: ['乙'] }
    ]);
    expect(second.metadata.sheets[0]).toMatchObject({
      hiddenRows: [3, 4],
      filter: { range: 'A1:B4', column: 1, values: ['乙'] }
    });
    const sheetXml = partOf(second.document, 'xl/worksheets/sheet9.xml');
    expect(sheetXml).not.toContain('<row r="2" hidden');
    expect(sheetXml).toContain('<row r="3" hidden="1">');
    // Numeric keys filter through the second column just the same.
    const numeric = engine.apply(roster(), [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 2, values: ['1'] }
    ]);
    expect(numeric.metadata.sheets[0]).toMatchObject({
      hiddenRows: [2, 4],
      filter: { range: 'A1:B4', column: 2, values: ['1'] }
    });
    // Clearing strips the criteria and restores every row of the range.
    const cleared = engine.apply(first.document, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', values: null }
    ]);
    expect(cleared.metadata.sheets[0]).toMatchObject({ hiddenRows: [], filter: null });
    const clearedXml = partOf(cleared.document, 'xl/worksheets/sheet9.xml');
    expect(clearedXml).toContain('<autoFilter ref="A1:B4"/>');
    expect(clearedXml).not.toContain('hidden="1"');
    expect(clearedXml).toContain('<c r="A2" t="inlineStr"><is><t>乙</t></is></c>');
    // The dropdown (and its _FilterDatabase name) survives a clear.
    expect(partOf(cleared.document, 'xl/workbook.xml')).toContain('_xlnm._FilterDatabase');
  });

  test('refuses range mismatches, silent criteria removal and sorting a filtered range', () => {
    const engine = new XlsxFormatEngine();
    const filtered = engine.apply(roster(), [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: ['甲'] }
    ]);
    expect(() =>
      engine.apply(filtered.document, [
        { type: 'filterRange', sheetId: 's5', range: 'A1:B5', column: 1, values: ['甲'] }
      ])
    ).toThrow(/does not match the existing auto filter/);
    // Removing the auto filter outright would strand the hidden rows.
    expect(() =>
      engine.apply(filtered.document, [
        { type: 'setAutoFilter', sheetId: 's5', range: 'A1:B4', enabled: false }
      ])
    ).toThrow(/Clear the active filter/);
    // Sorting a filtered range would move cells under positional hidden flags.
    expect(() =>
      engine.apply(filtered.document, [
        { type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 2, header: true }
      ])
    ).toThrow(/clear the filter first/);
    // After clearing, both operations become available again.
    const cleared = engine.apply(filtered.document, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', values: null }
    ]);
    const sorted = engine.apply(cleared.document, [
      { type: 'sortRange', sheetId: 's5', range: 'A1:B4', sortColumn: 2, header: true }
    ]);
    expect(sorted.metadata.sheets[0]).toMatchObject({ hiddenRows: [] });
    const removed = engine.apply(cleared.document, [
      { type: 'setAutoFilter', sheetId: 's5', range: 'A1:B4', enabled: false }
    ]);
    expect(partOf(removed.document, 'xl/worksheets/sheet9.xml')).not.toContain('<autoFilter');
  });

  test('validates filter commands and keeps clears without a filter byte-identical', () => {
    const engine = new XlsxFormatEngine();
    const source = roster();
    // A header-only range cannot host a value filter.
    expect(() =>
      engine.apply(source, [
        { type: 'filterRange', sheetId: 's5', range: 'A1:B1', column: 1, values: ['甲'] }
      ])
    ).toThrow(/filter target is invalid/);
    for (const values of [[], ['甲', '甲'], ['甲', 3]])
      expect(() =>
        engine.apply(source, [
          { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values } as never
        ])
      ).toThrow(/filter target is invalid/);
    expect(() =>
      engine.apply(source, [
        { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 3, values: ['甲'] }
      ])
    ).toThrow(/filter target is invalid/);
    // Clearing carries no column, and an unknown key is still unknown.
    expect(() =>
      engine.apply(source, [
        { type: 'filterRange', sheetId: 's5', range: 'A1:B4', column: 1, values: null }
      ])
    ).toThrow(/filter target is invalid/);
    expect(() =>
      engine.apply(source, [
        {
          type: 'filterRange',
          sheetId: 's5',
          range: 'A1:B4',
          column: 1,
          values: ['甲'],
          reverse: true
        }
      ])
    ).toThrow(/filter target is invalid/);
    // Clearing a sheet that never had a filter changes nothing.
    const untouched = engine.apply(source, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', values: null }
    ]);
    expect(Buffer.from(untouched.document).equals(Buffer.from(source))).toBe(true);
    expect(untouched.metadata.sheets[0]).toMatchObject({ hiddenRows: [], filter: null });
  });
});

describe('XLSX charts', () => {
  const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
  const partOf = (document: Uint8Array, name: string): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part(name));
  const roster = (): Uint8Array =>
    fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>名字</t></is></c><c r="B1" t="inlineStr"><is><t>数量</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>乙</t></is></c><c r="B2"><v>3</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>甲</t></is></c><c r="B3"><v>1</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>丙</t></is></c><c r="B4"><v>2</v></c></row>' +
        '</sheetData></worksheet>'
    );
  const chartCommand = {
    type: 'insertChart',
    sheetId: 's5',
    anchor: 'D2',
    chartType: 'bar',
    title: '库存',
    categories: 'A2:A4',
    series: [{ range: 'B2:B4', name: '数量' }]
  } as const;

  test('inserts a bar chart with explicit refs and cached values, and reads it back', () => {
    const engine = new XlsxFormatEngine();
    const charted = engine.apply(roster(), [chartCommand]);
    expect(charted.metadata.sheets[0]!.charts).toEqual([
      {
        anchor: 'D2',
        chartType: 'bar',
        title: '库存',
        categories: { range: 'A2:A4', values: ['乙', '甲', '丙'] },
        series: [{ name: '数量', range: 'B2:B4', values: ['3', '1', '2'] }]
      }
    ]);
    // The chart part carries absolute same-sheet refs and literal caches.
    const chartXml = partOf(charted.document, 'xl/charts/chart1.xml');
    expect(chartXml).toContain('<c:tx><c:v>数量</c:v></c:tx>');
    expect(chartXml).toContain('<c:f>Data!$B$2:$B$4</c:f>');
    expect(chartXml).toContain('<c:ptCount val="3"/><c:pt idx="0"><c:v>3</c:v></c:pt>');
    expect(chartXml).toContain('<c:pt idx="1"><c:v>1</c:v></c:pt>');
    expect(chartXml).toContain('<c:f>Data!$A$2:$A$4</c:f>');
    expect(chartXml).toContain('<c:pt idx="2"><c:v>丙</c:v></c:pt>');
    expect(chartXml).toContain('<c:barDir val="col"/><c:grouping val="clustered"/>');
    expect(chartXml).toContain('<c:axId val="111111111"/>');
    expect(chartXml).toContain('<c:dispBlanksAs val="gap"/>');
    // The drawing anchors a chart frame at D2 spanning 8 columns by 16 rows.
    const drawingXml = partOf(charted.document, 'xl/drawings/drawing1.xml');
    expect(drawingXml).toContain('<xdr:twoCellAnchor editAs="oneCell">');
    expect(drawingXml).toContain('<xdr:col>3</xdr:col>');
    expect(drawingXml).toContain('<xdr:row>1</xdr:row>');
    expect(drawingXml).toContain('<xdr:col>10</xdr:col>');
    expect(drawingXml).toContain('name="图表 1"');
    expect(drawingXml).toContain(`uri="${CHART_NS}"`);
    expect(partOf(charted.document, 'xl/drawings/_rels/drawing1.xml.rels')).toContain(
      'Target="../charts/chart1.xml"'
    );
    // The worksheet gains exactly one drawing reference and the r namespace.
    const sheetXml = partOf(charted.document, 'xl/worksheets/sheet9.xml');
    expect(sheetXml).toContain(`xmlns:r="${REL}"`);
    expect(sheetXml.match(/<drawing /g)).toHaveLength(1);
    expect(partOf(charted.document, 'xl/worksheets/_rels/sheet9.xml.rels')).toContain(
      'Target="../drawings/drawing1.xml"'
    );
    const types = partOf(charted.document, '[Content_Types].xml');
    expect(types).toContain('PartName="/xl/charts/chart1.xml"');
    expect(types).toContain('PartName="/xl/drawings/drawing1.xml"');
    // A chartless workbook reports no charts view at all.
    expect(engine.inspect(roster()).metadata.sheets[0]!.charts).toBeUndefined();
  });

  test('refreshes cached chart values when source cells change and stays idle otherwise', () => {
    const engine = new XlsxFormatEngine();
    const charted = engine.apply(roster(), [chartCommand]);
    const refreshed = engine.apply(charted.document, [
      { type: 'setTableCell', sheetId: 's5', cell: 'B2', number: 10 }
    ]);
    expect(refreshed.metadata.sheets[0]!.charts![0]!.series[0]!.values).toEqual(['10', '1', '2']);
    expect(partOf(refreshed.document, 'xl/charts/chart1.xml')).toContain(
      '<c:pt idx="0"><c:v>10</c:v></c:pt>'
    );
    expect(partOf(refreshed.document, 'xl/charts/chart1.xml')).not.toContain(
      '<c:pt idx="0"><c:v>3</c:v></c:pt>'
    );
    // Overwriting a numeric cell with text drops its cache point to a gap —
    // text never masquerades as a zero.
    const textual = engine.apply(refreshed.document, [
      { type: 'setTableCell', sheetId: 's5', cell: 'B2', value: '十' }
    ]);
    expect(textual.metadata.sheets[0]!.charts![0]!.series[0]!.values).toEqual(['', '1', '2']);
    // A batch that changes no cell rewrites nothing: chart caches that
    // already match the sheet keep the package byte-identical.
    const again = engine.apply(textual.document, [
      { type: 'filterRange', sheetId: 's5', range: 'A1:B4', values: null }
    ]);
    expect(Buffer.from(again.document).equals(Buffer.from(textual.document))).toBe(true);
  });

  test('writes line and pie variants and refuses pie with multiple series', () => {
    const engine = new XlsxFormatEngine();
    const line = engine.apply(roster(), [
      {
        type: 'insertChart',
        sheetId: 's5',
        anchor: 'F2',
        chartType: 'line',
        series: [{ range: 'B2:B4' }]
      }
    ]);
    const lineXml = partOf(line.document, 'xl/charts/chart1.xml');
    expect(lineXml).toContain('<c:lineChart><c:grouping val="standard"/>');
    expect(lineXml).toContain('<c:marker val="1"/>');
    expect(lineXml).toContain('<c:tx><c:v>系列 1</c:v></c:tx>');
    expect(lineXml).toContain('<c:autoTitleDeleted val="1"/>');
    expect(line.metadata.sheets[0]!.charts![0]).toMatchObject({
      anchor: 'F2',
      chartType: 'line',
      title: '',
      series: [{ name: '系列 1', values: ['3', '1', '2'] }]
    });
    const pie = engine.apply(roster(), [
      {
        type: 'insertChart',
        sheetId: 's5',
        anchor: 'F2',
        chartType: 'pie',
        series: [{ range: 'B2:B4', name: '份额' }]
      }
    ]);
    const pieXml = partOf(pie.document, 'xl/charts/chart1.xml');
    expect(pieXml).toContain('<c:pieChart><c:varyColors val="1"/>');
    expect(pieXml).toContain('<c:firstSliceAng val="0"/>');
    expect(pieXml).not.toContain('<c:axId');
    expect(() =>
      engine.apply(roster(), [
        {
          type: 'insertChart',
          sheetId: 's5',
          anchor: 'F2',
          chartType: 'pie',
          series: [{ range: 'B2:B4' }, { range: 'A2:A4' }]
        }
      ])
    ).toThrow(/chart command is invalid/);
  });

  test('merges a second chart into the same drawing with its own relationship', () => {
    const engine = new XlsxFormatEngine();
    const charted = engine.apply(roster(), [
      chartCommand,
      {
        type: 'insertChart',
        sheetId: 's5',
        anchor: 'D20',
        chartType: 'line',
        series: [{ range: 'B2:B4', name: '走势' }]
      }
    ]);
    const view = charted.metadata.sheets[0]!.charts!;
    expect(view).toHaveLength(2);
    expect(view[1]).toMatchObject({ anchor: 'D20', chartType: 'line' });
    expect(view[1]!.series[0]).toMatchObject({ name: '走势', values: ['3', '1', '2'] });
    const drawingXml = partOf(charted.document, 'xl/drawings/drawing1.xml');
    expect(drawingXml.match(/<xdr:twoCellAnchor/g)).toHaveLength(2);
    expect(drawingXml).toContain('id="2" name="图表 1"');
    expect(drawingXml).toContain('id="3" name="图表 2"');
    const rels = partOf(charted.document, 'xl/drawings/_rels/drawing1.xml.rels');
    expect(rels.match(/\/chart" Target="..\/charts\/chart[12].xml"/g)).toHaveLength(2);
    expect(partOf(charted.document, 'xl/worksheets/sheet9.xml').match(/<drawing /g)).toHaveLength(
      1
    );
    const types = partOf(charted.document, '[Content_Types].xml');
    expect(types).toContain('PartName="/xl/charts/chart1.xml"');
    expect(types).toContain('PartName="/xl/charts/chart2.xml"');
  });

  test('leaves blank and error cells as gaps in the caches, never as zeros', () => {
    const engine = new XlsxFormatEngine();
    const sparse = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>名字</t></is></c><c r="B1" t="inlineStr"><is><t>数量</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>乙</t></is></c><c r="B2"><v>3</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>丙</t></is></c><c r="B4" t="e"><v>#DIV/0!</v></c></row>' +
        '</sheetData></worksheet>'
    );
    const charted = engine.apply(sparse, [
      {
        type: 'insertChart',
        sheetId: 's5',
        anchor: 'D2',
        chartType: 'bar',
        categories: 'A2:A4',
        series: [{ range: 'B2:B4' }]
      }
    ]);
    const chart = charted.metadata.sheets[0]!.charts![0]!;
    expect(chart.categories!.values).toEqual(['乙', '', '丙']);
    expect(chart.series[0]!.values).toEqual(['3', '', '']);
    const chartXml = partOf(charted.document, 'xl/charts/chart1.xml');
    expect(chartXml).toContain(
      '<c:ptCount val="3"/><c:pt idx="0"><c:v>3</c:v></c:pt></c:numCache>'
    );
    expect(chartXml).toContain('<c:pt idx="2"><c:v>丙</c:v></c:pt></c:strCache>');
    expect(chartXml).not.toContain('<c:v>0</c:v>');
    expect(chartXml).not.toContain('#DIV/0!');
  });

  test('refuses foreign drawings and validates chart commands', () => {
    const engine = new XlsxFormatEngine();
    const foreign = zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
      ),
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="5" r:id="rId8"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId8" Type="${REL}/worksheet" Target="worksheets/sheet9.xml"/></Relationships>`
      ),
      'xl/worksheets/sheet9.xml': bytes(
        `<worksheet xmlns="${SHEET}" xmlns:r="${REL}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><drawing r:id="rId1"/></worksheet>`
      ),
      'xl/worksheets/_rels/sheet9.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`
      ),
      'xl/drawings/drawing1.xml': bytes(
        `<xdr:wsDr xmlns:xdr="${DRAWING_NS}"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="100" cy="100"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="图"/></xdr:nvPicPr></xdr:pic></xdr:oneCellAnchor></xdr:wsDr>`
      )
    });
    expect(() => engine.apply(foreign, [chartCommand])).toThrow(/cannot extend/);
    // Command validation: unknown keys, anchors, types, sizes, and shapes.
    const invalid: unknown[] = [
      { ...chartCommand, extra: 1 },
      { ...chartCommand, anchor: 'D' },
      { ...chartCommand, chartType: 'scatter' },
      { ...chartCommand, title: '标'.repeat(121) },
      { ...chartCommand, categories: 'A2:A258' },
      { ...chartCommand, series: [] },
      { ...chartCommand, series: Array.from({ length: 9 }, () => ({ range: 'B2:B4' })) },
      { ...chartCommand, series: [{ range: 'B2:B4', extra: 1 }] },
      { ...chartCommand, series: [{ range: 'B2:B4', name: '名'.repeat(256) }] }
    ];
    for (const command of invalid)
      expect(() => engine.apply(roster(), [command])).toThrow(/chart command is invalid/);
  });
});

describe('XLSX selection statistics support', () => {
  test('reports the stored kind of every cell for visible-selection statistics', () => {
    const engine = new XlsxFormatEngine();
    const source = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>乙</t></is></c><c r="B1"><v>3</v></c><c r="C1" t="b"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2" t="e"><v>#DIV/0!</v></c></row>' +
        '</sheetData></worksheet>'
    );
    const result = engine.inspect(source);
    const kindAt = (reference: string): string =>
      (
        result.metadata.sheets[0]!.cells.find((item) => item.cell === reference) as {
          kind: string;
        }
      ).kind;
    expect(kindAt('A1')).toBe('text');
    expect(kindAt('A2')).toBe('number');
    expect(kindAt('B1')).toBe('number');
    expect(kindAt('C1')).toBe('boolean');
    expect(kindAt('B2')).toBe('error');
  });
});
