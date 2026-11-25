import { describe, expect, it } from 'vitest';
import { XlsxFormatEngine } from '../service/src/xlsx-format';
import { sheetFormatPatch, sheetNumberFormat } from '../client/officeSheetEditing';

interface FormatView {
  numberFormat?: string;
  numberFormatId?: number;
}
interface CellView {
  cell: string;
  value?: string;
  rawValue?: string;
  format?: FormatView;
}
interface SheetView {
  sheetId: string;
  cells: CellView[];
}

/** The toolbar reads cells exactly as the engine inspects them; no mocks. */
function workbookWithFormats() {
  const engine = new XlsxFormatEngine();
  let document = (engine.create('格式') as { document: Uint8Array }).document;
  const sheetId = (engine.inspect(document).metadata as unknown as { sheets: SheetView[] })
    .sheets[0]!.sheetId;
  document = engine.apply(document, [
    { type: 'setTableCell', sheetId, cell: 'A1', value: '001' },
    { type: 'setCellStyle', sheetId, cell: 'A1', numberFormat: '@' },
    { type: 'setTableCell', sheetId, cell: 'B1', value: '42' },
    { type: 'setCellStyle', sheetId, cell: 'B1', numberFormat: '0.00' },
    { type: 'setTableCell', sheetId, cell: 'C1', value: '45292' }
  ] as never).document;
  const cell = (address: string) =>
    (engine.inspect(document).metadata as unknown as { sheets: SheetView[] }).sheets[0]!.cells.find(
      (item) => item.cell === address
    )!;
  return {
    sheetId,
    cell,
    apply: (commands: unknown[]) => {
      document = engine.apply(document, commands as never).document;
    }
  };
}

describe('number formats in a real workbook', () => {
  it('names a text-formatted cell and lets the format painter copy it', () => {
    const { sheetId, cell, apply } = workbookWithFormats();
    const text = cell('A1');
    // Excel keeps the built-in text format as an id and never writes `@`.
    expect(text.format).toMatchObject({ numberFormatId: 49 });
    expect(text.format?.numberFormat).toBeUndefined();
    expect(sheetNumberFormat(text.format?.numberFormatId ?? 0)).toBe('@');

    const patch = sheetFormatPatch(text.format ?? {});
    expect(patch.numberFormat).toBe('@');

    // Paint the copied format onto C1, which was General.
    apply([{ type: 'setCellStyle', sheetId, cell: 'C1', ...(patch as { numberFormat: string }) }]);
    expect(cell('C1').format).toMatchObject({ numberFormatId: 49 });
  });

  it('keeps the formats the client already resolved unchanged', () => {
    const { cell } = workbookWithFormats();
    expect(cell('B1').format).toMatchObject({ numberFormatId: 2 });
    expect(sheetFormatPatch(cell('B1').format ?? {})).toMatchObject({ numberFormat: '0.00' });
    // A General cell still copies no number format, as before.
    expect(sheetFormatPatch(cell('C1').format ?? {}).numberFormat).toBeUndefined();
  });
});
