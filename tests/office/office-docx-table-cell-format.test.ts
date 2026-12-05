import { expect, it } from 'vitest';
import { zipFromParts } from '@keeco/office-kernel';
import { DocxFormatEngine } from '../../packages/plugins/src/modules/office/service/src/docx-format.js';
import { OoxmlPackage } from '../../packages/plugins/src/modules/office/service/src/ooxml-package.js';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const bytes = (value: string) => new TextEncoder().encode(value);
const engine = new DocxFormatEngine();
const fixture = () =>
  zipFromParts({
    'word/document.xml': bytes(
      `<w:document xmlns:w="${word}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body><w:tbl><w:tr><w:tc><w:p w14:paraId="0000000B"><w:r><w:t>Cell</w:t></w:r></w:p></w:tc><w:tc><w:p w14:paraId="0000000C"><w:r><w:t>Other</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`
    )
  });
const documentXml = (content: Uint8Array) =>
  new TextDecoder().decode(new OoxmlPackage(content).part('word/document.xml'));
type Block = {
  blockId: string;
  type: string;
  row?: number;
  column?: number;
  table?: string;
};
type Table = { cells?: Array<{ row: number; column: number; background?: string; verticalAlign?: string }> };

it('sets a table cell vertical alignment and background and reads them back', () => {
  const aligned = engine.apply(fixture(), [
    { type: 'setTableCellFormat', blockId: 'p11', verticalAlign: 'middle', background: '#FF0000' }
  ]);
  const xml = documentXml(aligned.document);
  expect(xml).toContain('<w:vAlign w:val="center"/>');
  expect(xml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="FF0000"/>');
  const table = (aligned.metadata['blocks'] as Block[]).find((block) => block.type === 'table') as
    | (Block & Table)
    | undefined;
  const cell = table?.cells?.find((item) => item.row === 0 && item.column === 0);
  expect(cell?.verticalAlign).toBe('middle');
  expect(cell?.background).toBe('FF0000');
  // The other cell stays untouched.
  expect(table?.cells?.find((item) => item.column === 1)?.verticalAlign).toBeUndefined();
});

it('clears a table cell vertical alignment and background with none', () => {
  const styled = engine.apply(fixture(), [
    { type: 'setTableCellFormat', blockId: 'p11', verticalAlign: 'bottom', background: '#00FF00' }
  ]);
  const cleared = engine.apply(styled.document, [
    { type: 'setTableCellFormat', blockId: 'p11', verticalAlign: 'none', background: 'none' }
  ]);
  const xml = documentXml(cleared.document);
  expect(xml).not.toContain('w:vAlign');
  expect(xml).not.toContain('w:shd');
  const table = (cleared.metadata['blocks'] as Block[]).find(
    (block) => block.type === 'table'
  ) as (Block & Table) | undefined;
  const cell = table?.cells?.find((item) => item.row === 0 && item.column === 0);
  expect(cell?.verticalAlign).toBeUndefined();
  expect(cell?.background).toBeUndefined();
});

it('rejects a cell format for a paragraph that is not inside a table', () => {
  const blank = engine.create('Body', 'blank').document;
  const blocks = engine.inspect(blank).metadata['blocks'] as Block[];
  const paragraph = blocks.find((block) => block.type === 'paragraph')!;
  expect(() =>
    engine.apply(blank, [
      { type: 'setTableCellFormat', blockId: paragraph.blockId, verticalAlign: 'middle' }
    ])
  ).toThrow(/not inside a table cell/);
});

it('rejects an invalid colour and an empty cell format', () => {
  expect(() =>
    engine.apply(fixture(), [
      { type: 'setTableCellFormat', blockId: 'p11', background: 'red' }
    ])
  ).toThrow(/table cell format/);
  expect(() =>
    engine.apply(fixture(), [{ type: 'setTableCellFormat', blockId: 'p11' } as never])
  ).toThrow(/table cell format/);
});
