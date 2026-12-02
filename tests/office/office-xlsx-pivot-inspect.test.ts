import { expect, test } from 'vitest';
import { zipFromParts } from '@keeco/office-kernel';
import { XlsxFormatEngine } from '../../packages/plugins/src/modules/office/service/src/xlsx-format.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
const SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

const engine = new XlsxFormatEngine();

/** A workbook whose sheet1 owns one pivot table, pivoting from a shared cache. */
function pivotFixture(): Uint8Array {
  return zipFromParts({
    '[Content_Types].xml': bytes(
      `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-document.spreadsheetml.worksheet+xml"/></Types>`
    ),
    'xl/workbook.xml': bytes(
      `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`
    ),
    'xl/worksheets/sheet1.xml': bytes(
      `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
    ),
    'xl/worksheets/_rels/sheet1.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>`
    ),
    'xl/pivotTables/pivotTable1.xml': bytes(
      `<pivotTableDefinition xmlns="${SHEET}" name="PivotTable1"><location ref="A3:B6" firstHeaderRow="1"/>` +
        `<rowFields count="1"><field x="0"/></rowFields>` +
        `<colFields count="1"><field x="1"/></colFields>` +
        `<dataFields count="1"><dataField fld="2" name="求和项:金额"/></dataFields>` +
        `</pivotTableDefinition>`
    ),
    'xl/pivotTables/_rels/pivotTable1.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>`
    ),
    'xl/pivotCache/pivotCacheDefinition1.xml': bytes(
      `<pivotCacheDefinition xmlns="${SHEET}" recordCount="2">` +
        `<cacheSource><worksheetSource sheet="Data" ref="A1:C20"/></cacheSource>` +
        `<cacheFields count="3">` +
        `<cacheField name="地区"/><cacheField name="季度"/><cacheField name="金额"/>` +
        `</cacheFields>` +
        `</pivotCacheDefinition>`
    ),
    'xl/styles.xml': bytes(
      `<styleSheet xmlns="${SHEET}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`
    )
  });
}

test('keeps a pivot-only sheet editable, exposing the pivot output range', () => {
  const result = engine.inspect(pivotFixture());
  const sheet = (result.metadata.sheets as Record<string, unknown>[])[0]!;
  // A pivot-only workbook no longer locks the whole sheet; only the output
  // range (pivotRanges) stays read-only.
  expect(sheet['editable']).toBe(true);
  expect(sheet['readOnlyCode']).toBeUndefined();
  expect(sheet['readOnlyReason']).toBeUndefined();
  expect(sheet['pivotRanges']).toEqual(['A3:B6']);
  expect(sheet['pivotReadOnly']).toBe(true);
  expect(sheet['pivots']).toEqual([
    {
      name: 'PivotTable1',
      ref: 'A3:B6',
      cacheId: 'xl/pivotCache/pivotCacheDefinition1.xml',
      summary: {
        source: 'Data!A1:C20',
        rows: [{ name: '地区', field: 0 }],
        columns: [{ name: '季度', field: 1 }],
        values: [{ name: '求和项:金额', field: 2 }]
      }
    }
  ]);
});

test('edits cells outside the pivot output but refuses edits inside it', () => {
  const source = pivotFixture();
  // A1 is outside the pivot's A3:B6 output: the write goes through.
  const written = engine.apply(source, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', number: 42 }
  ]).document;
  const sheet = (engine.inspect(written).metadata.sheets as Record<string, unknown>[])[0]!;
  expect((sheet['cells'] as Array<{ cell: string; value: string }>)[0]).toMatchObject({
    cell: 'A1',
    value: '42'
  });
  // A4 is inside the pivot output: the write is refused.
  expect(() =>
    engine.apply(source, [{ type: 'setTableCell', sheetId: 's1', cell: 'A4', number: 1 }])
  ).toThrow(/数据透视表|pivot/i);
  // A range straddling the pivot is refused too.
  expect(() =>
    engine.apply(source, [
      {
        type: 'setRangeValues',
        sheetId: 's1',
        range: 'A3:B4',
        values: [
          ['x', 'y'],
          ['z', 'w']
        ]
      }
    ])
  ).toThrow(/数据透视表|pivot/i);
});

test('leaves an ordinary sheet editable with no pivot or reason', () => {
  const result = engine.inspect(
    zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-document.spreadsheetml.worksheet+xml"/></Types>`
      ),
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`
      ),
      'xl/worksheets/sheet1.xml': bytes(
        `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
      ),
      'xl/styles.xml': bytes(
        `<styleSheet xmlns="${SHEET}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`
      )
    })
  );
  const sheet = (result.metadata.sheets as Record<string, unknown>[])[0]!;
  expect(sheet['editable']).toBe(true);
  expect(sheet['pivots']).toBeUndefined();
  expect(sheet['readOnlyReason']).toBeUndefined();
});

test('omits the summary when the cache definition part is missing', () => {
  const result = engine.inspect(
    zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-document.spreadsheetml.worksheet+xml"/></Types>`
      ),
      'xl/workbook.xml': bytes(
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`
      ),
      'xl/worksheets/sheet1.xml': bytes(
        `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
      ),
      'xl/worksheets/_rels/sheet1.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>`
      ),
      'xl/pivotTables/pivotTable1.xml': bytes(
        `<pivotTableDefinition xmlns="${SHEET}" name="PivotTable1"><location ref="A3:B6"/></pivotTableDefinition>`
      ),
      'xl/pivotTables/_rels/pivotTable1.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>`
      ),
      'xl/styles.xml': bytes(
        `<styleSheet xmlns="${SHEET}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`
      )
    })
  );
  const sheet = (result.metadata.sheets as Record<string, unknown>[])[0]!;
  const pivots = sheet['pivots'] as Array<Record<string, unknown>>;
  expect(pivots).toHaveLength(1);
  expect(pivots[0]!['summary']).toBeUndefined();
});
