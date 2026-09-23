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
    expect(engine.capabilities()).toMatchObject({ available: false, commands: [] });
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
            { cell: 'B1', value: '3', formula: 'A2+1', calculation: 'deferred' },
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

  test('rejects invalid worksheet targets and keeps sparse sheets read-only', () => {
    const engine = new XlsxFormatEngine();
    const content = fixture(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="100001"><c r="A100001"><v>7</v></c></row></sheetData></worksheet>`
    );
    expect(engine.inspect(content).metadata).toMatchObject({
      sheets: [{ readOnlyCode: 'sparse_range_exceeded', editable: false }]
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
            { cell: 'B1', value: '', formula: 'A2+1', calculation: 'deferred' },
            { cell: 'C1', value: 'Updated', format: { bold: true, fontName: 'Arial' } },
            { cell: 'A2', value: '2' },
            { cell: 'B2', value: '4' },
            { cell: 'D2', formula: 'B2*2', calculation: 'deferred' }
          ]
        }
      ]
    });
    const sheetXml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('xl/worksheets/sheet9.xml')
    );
    expect(sheetXml).toContain('r="C1" s="1"');
    expect(sheetXml).toContain('<f>B2*2</f>');
    expect(sheetXml).not.toContain('<f>A2+1</f><v>3</v>');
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
            { cell: 'B2', value: '', formula: 'A2*2', calculation: 'deferred' },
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
      engine.apply(original, [{ type: 'sortRange', sheetId: 's5', range: 'A1:B2' }])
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
  });
});
