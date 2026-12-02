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
      `<pivotTableDefinition xmlns="${SHEET}" name="PivotTable1"><location ref="A3:B6" firstHeaderRow="1"/></pivotTableDefinition>`
    ),
    'xl/pivotTables/_rels/pivotTable1.xml.rels': bytes(
      `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>`
    ),
    'xl/pivotCache/pivotCacheDefinition1.xml': bytes(
      `<pivotCacheDefinition xmlns="${SHEET}" recordCount="2"/>`
    ),
    'xl/styles.xml': bytes(
      `<styleSheet xmlns="${SHEET}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`
    )
  });
}

test('exposes a pivot table on its sheet and names the read-only reason', () => {
  const result = engine.inspect(pivotFixture());
  const sheet = (result.metadata.sheets as Record<string, unknown>[])[0]!;
  expect(sheet['editable']).toBe(false);
  expect(sheet['readOnlyCode']).toBe('structured_workbook');
  expect(sheet['readOnlyReason']).toBe('此工作表含数据透视表，暂为只读。');
  expect(sheet['pivots']).toEqual([
    {
      name: 'PivotTable1',
      ref: 'A3:B6',
      cacheId: 'xl/pivotCache/pivotCacheDefinition1.xml'
    }
  ]);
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
