import { describe, expect, test } from 'vitest';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { parseZip, zipFromParts } from '@keeco/office-kernel';
import { DocxFormatEngine } from '../../packages/office/src/docx-format.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WORD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

function contentTypes(): Uint8Array {
  return bytes(
    `<Types xmlns="${CONTENT_TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
  );
}

function documentFixture(): Uint8Array {
  const document = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="${WORD}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
<w:body>
  <w:p w14:paraId="0000000A"><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
    <w:r><w:t>Hello</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve"> world</w:t></w:r>
  </w:p>
  <w:tbl><w:tr><w:tc><w:p w14:paraId="0000000B"><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  <w:sectPr><w:pgSz w:w="11906" w:h="16838" w:code="9"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720"/></w:sectPr>
</w:body></w:document>`;
  const core =
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Sample</dc:title></cp:coreProperties>';
  return zipFromParts({
    '[Content_Types].xml': contentTypes(),
    'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
    'word/document.xml': bytes(document),
    'docProps/core.xml': bytes(core),
    'custom/unknown.bin': Uint8Array.from([1, 2, 3])
  });
}

describe('Word format computation', () => {
  test('inspects original paragraphs, table cells, layout and title without rewriting the package', () => {
    const source = documentFixture();
    const result = new DocxFormatEngine().inspect(source);
    expect(result.document).toBe(source);
    expect(result.metadata).toMatchObject({
      kind: 'docx',
      title: 'Sample',
      blocks: [
        {
          blockId: 'p10',
          type: 'paragraph',
          text: 'Hello\t world',
          style: 'Heading1',
          editable: true
        },
        { blockId: 'p11', type: 'cell', text: 'Cell', table: 't1', row: 0, column: 0 },
        { blockId: 't1', type: 'table', rows: 1, columns: 1 }
      ],
      pageLayout: { pageSize: 'A4', orientation: 'portrait', marginTopPt: 72 },
      statistics: { paragraphs: 2, tables: 1, characters: 16 }
    });
  });

  test('marks paragraphs with embedded links preserve-only', () => {
    const source = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:hyperlink><w:r><w:t>Linked</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`
      )
    });
    const inspected = new DocxFormatEngine().inspect(source);
    expect(inspected.metadata).toMatchObject({
      blocks: [{ blockId: 'p1', text: 'Linked', editable: false }]
    });
  });

  test('creates an editable report template with its own Word parts and exact-byte export', () => {
    const engine = new DocxFormatEngine();
    const created = engine.create('Quarterly review', 'report');
    const inspected = engine.inspect(created.document);
    expect(inspected.metadata).toMatchObject({
      title: 'Quarterly review',
      statistics: { paragraphs: 9, tables: 0 }
    });
    expect(
      (inspected.metadata['blocks'] as Array<{ text: string }>).map((block) => block.text)
    ).toContain('二、主要进展');
    const exported = engine.export(created.document);
    expect(exported.document).toBe(created.document);
    expect(new OoxmlPackage(created.document).has('word/styles.xml')).toBe(true);
    expect(
      (inspected.metadata['styles'] as Array<Record<string, unknown>>).slice(0, 2)
    ).toMatchObject([
      { id: 'Normal', default: true, format: { fontSizePt: 10.5 } },
      { id: 'Title', format: { fontSizePt: 28, bold: true } }
    ]);
    expect((inspected.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      style: 'Title',
      format: { fontSizePt: 28, bold: true }
    });
  });

  test('fills an empty report paragraph without corrupting its XML', () => {
    const engine = new DocxFormatEngine();
    const created = engine.create('协作接入验证文档', 'report');
    const edited = engine.apply(created.document, [
      { type: 'setTextBody', blockId: 'p3', text: 'Cordis Office 已在协作中装载。' }
    ]);
    expect((edited.metadata['blocks'] as Array<Record<string, unknown>>)[2]).toMatchObject({
      blockId: 'p3',
      text: 'Cordis Office 已在协作中装载。',
      editable: true
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(edited.document).part('word/document.xml')
    );
    expect(xml).toContain('<w:p w14:paraId="00000003"><w:r>');
    expect(xml).toContain('</w:r></w:p>');
  });

  test('replaces a scalar range without flattening unaffected runs or unknown parts', () => {
    const engine = new DocxFormatEngine();
    const original = documentFixture();
    const result = engine.apply(original, [
      { type: 'replaceTextRange', blockId: 'p10', start: 7, count: 5, text: 'team' }
    ]);
    expect((result.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      blockId: 'p10',
      text: 'Hello\t team',
      editable: true
    });
    const sourceParts = new Map(parseZip(original).entries.map((entry) => [entry.name, entry]));
    const updatedParts = new Map(
      parseZip(result.document).entries.map((entry) => [entry.name, entry])
    );
    expect(updatedParts.get('custom/unknown.bin')?.localRecord).toEqual(
      sourceParts.get('custom/unknown.bin')?.localRecord
    );
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml).toContain('<w:t>Hello</w:t>');
    expect(xml).toContain('<w:tab/>');
    expect(xml).toContain(' team');
  });

  test('gives imported paragraphs persistent IDs and refuses to flatten hyperlinks', () => {
    const engine = new DocxFormatEngine();
    const plain = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>Old</w:t></w:r></w:p></w:body></w:document>`
      )
    });
    const edited = engine.apply(plain, [{ type: 'setTextBody', blockId: 'p1', text: 'New' }]);
    expect(edited.metadata).toMatchObject({ blocks: [{ blockId: 'p1', text: 'New' }] });
    expect(
      new TextDecoder().decode(new OoxmlPackage(edited.document).part('word/document.xml'))
    ).toContain('w14:paraId="00000001"');
    const linked = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:hyperlink><w:r><w:t>Linked</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`
      )
    });
    expect(() =>
      engine.apply(linked, [{ type: 'setTextBody', blockId: 'p1', text: 'New' }])
    ).toThrow();
  });

  test('searches selected table cells and marks split graphemes unsafe', () => {
    const engine = new DocxFormatEngine();
    const source = documentFixture();
    expect(engine.search(source, 'Cell', 't1')).toMatchObject({
      document: source,
      metadata: {
        textSearch: {
          matchCount: 1,
          replaceable: true,
          locations: [{ blockId: 'p11', startCharacter: 0, endCharacter: 4, replaceable: true }]
        }
      }
    });
    const combining = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>a\u0301</w:t></w:r></w:p></w:body></w:document>`
      )
    });
    expect(engine.search(combining, 'a').metadata).toMatchObject({
      textSearch: {
        matchCount: 1,
        replaceable: false,
        locations: [{ blockId: 'p1', replaceable: false }]
      }
    });
  });

  test('bulk replacement checks the exact baseline count and preserves unaffected parts', () => {
    const engine = new DocxFormatEngine();
    const source = documentFixture();
    expect(() =>
      engine.apply(source, [
        { type: 'replaceAllText', find: 'l', replacement: 'L', expectedMatches: 3 }
      ])
    ).toThrow();
    const result = engine.apply(source, [
      { type: 'replaceAllText', find: 'l', replacement: 'L', expectedMatches: 5 }
    ]);
    expect((result.metadata['blocks'] as Array<Record<string, unknown>>).slice(0, 2)).toMatchObject(
      [
        { blockId: 'p10', text: 'HeLLo\t worLd' },
        { blockId: 'p11', text: 'CeLL' }
      ]
    );
    expect([...new OoxmlPackage(result.document).part('custom/unknown.bin')]).toEqual([1, 2, 3]);
    const scoped = engine.apply(source, [
      { type: 'replaceAllText', find: 'l', replacement: 'L', expectedMatches: 3, blockIds: ['p10'] }
    ]);
    expect((scoped.metadata['blocks'] as Array<Record<string, unknown>>).slice(0, 2)).toMatchObject(
      [{ text: 'HeLLo\t worLd' }, { text: 'Cell' }]
    );
  });

  test('bulk replacement edits table cell text while keeping the grid intact', () => {
    const engine = new DocxFormatEngine();
    // FLOW-AT-09: the replacement reaches cell paragraphs but the table
    // structure (tbl/tr/tc and the grid) survives untouched.
    const result = engine.apply(documentFixture(), [
      { type: 'replaceAllText', find: 'Cell', replacement: '单元格', expectedMatches: 1 }
    ]);
    const blocks = result.metadata['blocks'] as Array<Record<string, unknown>>;
    expect(blocks.find((block) => block['type'] === 'table')).toMatchObject({
      rows: 1,
      columns: 1
    });
    expect(blocks.find((block) => block['type'] === 'cell')).toMatchObject({ text: '单元格' });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml).toContain('<w:tc>');
    expect(xml).toContain('单元格');
    expect(xml).not.toContain('>Cell<');
  });

  test('bulk replacement respects emoji grapheme boundaries', () => {
    const engine = new DocxFormatEngine();
    // A flag emoji is two regional-indicator scalars forming one grapheme.
    const emoji = engine.apply(documentFixture(), [
      { type: 'setTextBody', blockId: 'p10', text: '前🇨🇳后' }
    ]).document;
    const replaced = engine.apply(emoji, [
      { type: 'replaceAllText', find: '🇨🇳', replacement: 'CN', expectedMatches: 1 }
    ]);
    const blocks = replaced.metadata['blocks'] as Array<Record<string, unknown>>;
    expect(blocks[0]).toMatchObject({ blockId: 'p10', text: '前CN后' });
    // Half of the flag is not an editable boundary — refused whole, never
    // mangled into a broken surrogate.
    expect(() =>
      engine.apply(emoji, [
        { type: 'replaceAllText', find: '🇨', replacement: 'X', expectedMatches: 1 }
      ])
    ).toThrow(/not safely editable/);
  });

  test('inserts paragraphs at an anchor and before the final section', () => {
    const engine = new DocxFormatEngine();
    const source = documentFixture();
    const result = engine.apply(source, [
      { type: 'insertParagraph', afterBlockId: 'p10', style: 'Heading1', text: 'Middle' },
      { type: 'insertParagraph', text: 'Last' }
    ]);
    const blocks = result.metadata['blocks'] as Array<Record<string, unknown>>;
    expect(blocks.map((block) => block['text']).filter((text) => text !== undefined)).toEqual([
      'Hello\t world',
      'Middle',
      'Cell',
      'Last'
    ]);
    expect(blocks[0]).toMatchObject({ blockId: 'p10' });
    expect(blocks[1]).toMatchObject({ style: 'Heading1', editable: true });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml.indexOf('Last')).toBeLessThan(xml.indexOf('<w:sectPr>'));
    expect([...new OoxmlPackage(result.document).part('custom/unknown.bin')]).toEqual([1, 2, 3]);
  });

  test('inserts into both empty and self-closing Word bodies', () => {
    const engine = new DocxFormatEngine();
    for (const body of ['<w:body></w:body>', '<w:body/>']) {
      const source = zipFromParts({
        'word/document.xml': bytes(`<w:document xmlns:w="${WORD}">${body}</w:document>`)
      });
      const result = engine.apply(source, [{ type: 'insertParagraph', text: 'First' }]);
      expect(result.metadata).toMatchObject({ blocks: [{ text: 'First', editable: true }] });
    }
  });

  test('deletes a paragraph but protects the last paragraph in a table cell', () => {
    const engine = new DocxFormatEngine();
    const source = documentFixture();
    expect(() => engine.apply(source, [{ type: 'deleteParagraph', blockId: 'p11' }])).toThrow();
    const result = engine.apply(source, [{ type: 'deleteParagraph', blockId: 'p10' }]);
    expect(
      (result.metadata['blocks'] as Array<Record<string, unknown>>).map((block) => block['blockId'])
    ).toEqual(['p11', 't1']);
  });

  test('inserts a bounded Word table with editable stable cell paragraphs', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      { type: 'insertTable', afterBlockId: 'p10', rows: 2, columns: 3 }
    ]);
    const blocks = result.metadata['blocks'] as Array<Record<string, unknown>>;
    expect(blocks.filter((block) => block['type'] === 'table')).toMatchObject([
      { blockId: 't1', rows: 2, columns: 3 },
      { blockId: 't2', rows: 1, columns: 1 }
    ]);
    expect(blocks.filter((block) => block['table'] === 't1')).toHaveLength(6);
    expect(
      blocks.filter((block) => block['table'] === 't1').every((block) => block['editable'])
    ).toBe(true);
    expect(() =>
      engine.apply(documentFixture(), [{ type: 'insertTable', rows: 21, columns: 1 }])
    ).toThrow();
  });

  test('updates page size and margins without dropping other section attributes', () => {
    const engine = new DocxFormatEngine();
    const source = documentFixture();
    const result = engine.apply(source, [
      {
        type: 'setPageLayout',
        pageLayout: { pageSize: 'Letter', orientation: 'landscape', marginLeftPt: 36 }
      }
    ]);
    expect(result.metadata).toMatchObject({
      pageLayout: {
        pageSize: 'Letter',
        orientation: 'landscape',
        widthPt: 792,
        heightPt: 612,
        marginLeftPt: 36,
        marginRightPt: 90
      }
    });
    expect([...new OoxmlPackage(result.document).part('custom/unknown.bin')]).toEqual([1, 2, 3]);
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml).toContain('w:code="9"');
    expect(xml).toContain('w:header="720"');
    expect(() =>
      engine.apply(source, [
        { type: 'setPageLayout', pageLayout: { marginLeftPt: 288, marginRightPt: 288 } }
      ])
    ).toThrow();
  });

  test('adds page layout to a Word document without a section', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      'word/document.xml': bytes(`<w:document xmlns:w="${WORD}"><w:body/></w:document>`)
    });
    const result = engine.apply(source, [
      { type: 'setPageLayout', pageLayout: { pageSize: 'Letter' } }
    ]);
    expect(result.metadata).toMatchObject({ pageLayout: { pageSize: 'Letter', widthPt: 612 } });
  });

  test('reports paragraph spacing and alignment alongside inherited style properties', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:line="360" w:before="240" w:after="120"/><w:ind w:firstLineChars="200"/><w:jc w:val="both"/></w:pPr><w:r><w:t>Styled</w:t></w:r></w:p></w:body></w:document>`
      ),
      'word/styles.xml': bytes(
        `<w:styles xmlns:w="${WORD}"><w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:rPr><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:basedOn w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`
      )
    });
    expect(engine.inspect(source).metadata).toMatchObject({
      blocks: [
        {
          style: 'Heading1',
          format: {
            fontSizePt: 11,
            bold: true,
            align: 'justify',
            lineSpacingPercent: 150,
            spaceBeforePt: 12,
            spaceAfterPt: 6,
            firstLineChars: 2
          }
        }
      ]
    });
  });

  test('keeps Word attributes namespaced when an imported document uses the default namespace', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      '[Content_Types].xml': bytes(`<ct:Types xmlns:ct="${CONTENT_TYPES}"/>`),
      'word/_rels/document.xml.rels': bytes(`<pr:Relationships xmlns:pr="${PACKAGE_REL}"/>`),
      'word/document.xml': bytes(
        `<document xmlns="${WORD}"><body><p><r><t>Original</t></r></p></body></document>`
      )
    });
    const result = engine.apply(source, [
      { type: 'insertParagraph', afterBlockId: 'p1', style: 'Heading1', text: 'New' }
    ]);
    expect(result.metadata).toMatchObject({
      blocks: [{ text: 'Original' }, { text: 'New', style: 'Heading1' }]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml).toContain(`xmlns:w="${WORD}"`);
    expect(xml).toContain('w:val="Heading1"');
    const packageFile = new OoxmlPackage(result.document);
    expect(new TextDecoder().decode(packageFile.part('[Content_Types].xml'))).toContain(
      '<ct:Override '
    );
    expect(new TextDecoder().decode(packageFile.part('word/_rels/document.xml.rels'))).toContain(
      '<pr:Relationship '
    );
  });

  test('sets paragraph format without rewriting text or unrelated package parts', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      {
        type: 'setParagraphStyle',
        blockId: 'p10',
        style: 'Heading2',
        align: 'center',
        lineSpacingPercent: 150,
        spaceBeforePt: 12,
        spaceAfterPt: 6,
        firstLineChars: 2,
        bold: true,
        italic: false,
        underline: true,
        fontSizePt: 14,
        textColor: '#A1B2C3'
      }
    ]);
    expect((result.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      text: 'Hello\t world',
      style: 'Heading2',
      format: {
        align: 'center',
        lineSpacingPercent: 150,
        spaceBeforePt: 12,
        spaceAfterPt: 6,
        firstLineChars: 2,
        bold: true,
        italic: false,
        underline: true,
        fontSizePt: 14,
        textColor: '#A1B2C3'
      }
    });
    expect([...new OoxmlPackage(result.document).part('custom/unknown.bin')]).toEqual([1, 2, 3]);
    const packageFile = new OoxmlPackage(result.document);
    expect(packageFile.has('word/styles.xml')).toBe(true);
    expect(result.metadata['styles']).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'Heading2' })])
    );
    expect(new TextDecoder().decode(packageFile.part('[Content_Types].xml'))).toContain(
      'PartName="/word/styles.xml"'
    );
    expect(new TextDecoder().decode(packageFile.part('word/_rels/document.xml.rels'))).toContain(
      'Target="styles.xml"'
    );
    expect(() =>
      engine.apply(documentFixture(), [
        { type: 'setParagraphStyle', blockId: 'p10', style: 'Unregistered' }
      ])
    ).toThrow();
  });

  test('sets whole-paragraph run font properties and rejects unsafe paragraphs', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      {
        type: 'setRunStyle',
        blockId: 'p10',
        fontLatin: 'Arial',
        fontEa: '宋体',
        bold: false,
        textColor: '#224466'
      }
    ]);
    expect((result.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      text: 'Hello\t world',
      runs: [
        { format: { fontLatin: 'Arial', fontEa: '宋体', bold: false, textColor: '#224466' } },
        { format: { fontLatin: 'Arial', fontEa: '宋体', bold: false, textColor: '#224466' } }
      ]
    });
    const linked = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:hyperlink><w:r><w:t>Link</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`
      )
    });
    expect(() =>
      engine.apply(linked, [{ type: 'setRunStyle', blockId: 'p1', bold: true }])
    ).toThrow();
  });

  test('formats only the selected scalar range, preserving other runs', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      { type: 'setRunStyle', blockId: 'p10', start: 1, count: 3, italic: true }
    ]);
    expect((result.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      text: 'Hello\t world',
      runs: [
        { text: 'H', format: {} },
        { text: 'ell', format: { italic: true } },
        { text: 'o', format: {} },
        { text: '\t world', format: {} }
      ]
    });
    const xml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(xml).toContain('<w:r><w:tab/><w:t xml:space="preserve"> world</w:t></w:r>');
  });

  test('range formatting spans runs but refuses a split grapheme', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      { type: 'setRunStyle', blockId: 'p10', start: 4, count: 4, bold: true }
    ]);
    const runs = (result.metadata['blocks'] as Array<Record<string, unknown>>)[0]![
      'runs'
    ] as Array<{
      text: string;
      format: Record<string, unknown>;
    }>;
    expect(runs.map((run) => run.text).join('')).toBe('Hello\t world');
    expect(
      runs
        .filter((run) => run.format['bold'])
        .map((run) => run.text)
        .join('')
    ).toBe('o\t w');
    const combining = zipFromParts({
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>a\u0301</w:t></w:r></w:p></w:body></w:document>`
      )
    });
    expect(() =>
      engine.apply(combining, [
        { type: 'setRunStyle', blockId: 'p1', start: 0, count: 1, bold: true }
      ])
    ).toThrow();
  });

  test('keeps an imported custom style part byte-identical when it already defines the style', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      '[Content_Types].xml': bytes(
        `<Types xmlns="${CONTENT_TYPES}"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/custom/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
      ),
      'word/_rels/document.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="custom/styles.xml"/></Relationships>`
      ),
      'word/custom/styles.xml': bytes(
        `<w:styles xmlns:w="${WORD}"><w:style w:type="paragraph" w:styleId="Custom"><w:name w:val="Custom"/><w:rPr><w:color w:val="445566"/></w:rPr></w:style></w:styles>`
      ),
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>Original</w:t></w:r></w:p></w:body></w:document>`
      )
    });
    const result = engine.apply(source, [
      { type: 'setParagraphStyle', blockId: 'p1', style: 'Custom' }
    ]);
    expect(result.metadata).toMatchObject({
      blocks: [{ style: 'Custom', format: { textColor: '#445566' } }]
    });
    const originalPart = parseZip(source).entries.find(
      (entry) => entry.name === 'word/custom/styles.xml'
    );
    const updatedPart = parseZip(result.document).entries.find(
      (entry) => entry.name === 'word/custom/styles.xml'
    );
    expect(updatedPart?.localRecord).toEqual(originalPart?.localRecord);
  });

  test('composes a bounded Word report with one explicit title and populated table', () => {
    const engine = new DocxFormatEngine();
    const result = engine.compose(documentFixture(), {
      kind: 'docx',
      title: '报告',
      replaceExisting: true,
      pageLayout: { pageSize: 'A4', orientation: 'landscape', marginLeftPt: 54 },
      blocks: [
        { type: 'paragraph', style: 'Heading1', text: '报告', align: 'center', bold: true },
        { type: 'paragraph', style: 'Normal', text: '正文内容' },
        {
          type: 'table',
          rows: [
            ['姓名', '进度'],
            ['张三', '完成']
          ]
        }
      ]
    });
    const blocks = result.metadata['blocks'] as Array<Record<string, unknown>>;
    expect(blocks.filter((block) => block['text'] === '报告')).toHaveLength(1);
    expect(blocks.some((block) => block['text'] === 'Hello\t world')).toBe(false);
    expect(blocks).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'table', rows: 2, columns: 2 })])
    );
    expect(blocks.filter((block) => block['table'] === 't1').map((block) => block['text'])).toEqual(
      ['姓名', '进度', '张三', '完成']
    );
    expect(result.metadata).toMatchObject({
      pageLayout: { orientation: 'landscape', marginLeftPt: 54 }
    });
    expect([...new OoxmlPackage(result.document).part('custom/unknown.bin')]).toEqual([1, 2, 3]);
    expect(() =>
      engine.compose(documentFixture(), {
        kind: 'docx',
        title: 'Bad',
        blocks: [{ type: 'paragraph', text: 'x', unexpected: true }]
      })
    ).toThrow();
  });

  test('appends composed blocks without deleting original paragraphs', () => {
    const engine = new DocxFormatEngine();
    const result = engine.compose(documentFixture(), {
      kind: 'docx',
      title: 'Appendix',
      blocks: [{ type: 'paragraph', style: 'Normal', text: 'New section' }]
    });
    const texts = (result.metadata['blocks'] as Array<Record<string, unknown>>)
      .map((block) => block['text'])
      .filter((text) => typeof text === 'string');
    expect(texts).toEqual(['Hello\t world', 'Cell', 'Appendix', 'New section']);
    expect(() =>
      engine.compose(documentFixture(), {
        kind: 'docx',
        title: 'Bad table',
        blocks: [{ type: 'table', rows: [['A', 'B'], ['C']] }]
      })
    ).toThrow();
  });
});

describe('Word page breaks (W-08)', () => {
  test('marks a paragraph to start on a new page and toggles the break off in place', () => {
    const engine = new DocxFormatEngine();
    const broken = engine.apply(documentFixture(), [
      { type: 'setParagraphStyle', blockId: 'p10', pageBreakBefore: true }
    ]);
    expect((broken.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      blockId: 'p10',
      pageBreakBefore: true
    });
    const brokenXml = new TextDecoder().decode(
      new OoxmlPackage(broken.document).part('word/document.xml')
    );
    expect(brokenXml).toContain('<w:pageBreakBefore w:val="1"/>');
    expect(brokenXml).toContain('<w:pStyle w:val="Heading1"/>');
    const cleared = engine.apply(broken.document, [
      { type: 'setParagraphStyle', blockId: 'p10', pageBreakBefore: false }
    ]);
    expect((cleared.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      blockId: 'p10',
      pageBreakBefore: false
    });
    expect(
      new TextDecoder().decode(new OoxmlPackage(cleared.document).part('word/document.xml'))
    ).toContain('<w:pageBreakBefore w:val="0"/>');
  });

  test('accepts a bare on-off page break marker by treating it as enabled', () => {
    const engine = new DocxFormatEngine();
    const marked = engine.apply(documentFixture(), [
      { type: 'setParagraphStyle', blockId: 'p10', pageBreakBefore: true }
    ]);
    // Rewrite the serialized marker to Word's attribute-less true form and
    // confirm inspect still reports the break as enabled.
    const packageFile = new OoxmlPackage(marked.document);
    const xml = new TextDecoder()
      .decode(packageFile.part('word/document.xml'))
      .replaceAll('<w:pageBreakBefore w:val="1"/>', '<w:pageBreakBefore/>');
    const view = engine.inspect(
      packageFile.replaceParts({ 'word/document.xml': new TextEncoder().encode(xml) })
    );
    expect((view.metadata['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      blockId: 'p10',
      pageBreakBefore: true
    });
  });

  test('rejects non-boolean page break values and run-style usage', () => {
    const engine = new DocxFormatEngine();
    expect(() =>
      engine.apply(documentFixture(), [
        { type: 'setParagraphStyle', blockId: 'p10', pageBreakBefore: 'yes' }
      ])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [
        { type: 'setRunStyle', blockId: 'p10', start: 0, count: 3, pageBreakBefore: true }
      ])
    ).toThrow(/invalid/);
  });
});

describe('Word page decorations (W-08)', () => {
  test('creates header and footer parts with page numbers and reads them back', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        header: { text: '公司文件', align: 'center' },
        footer: { pageNumbers: true, align: 'center' }
      }
    ]);
    expect(result.metadata['decorations']).toEqual({
      header: { text: '公司文件', align: 'center', pageNumbers: false },
      footer: { text: '', align: 'center', pageNumbers: true },
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const packageFile = new OoxmlPackage(result.document);
    expect(packageFile.has('word/header1.xml')).toBe(true);
    expect(packageFile.has('word/footer1.xml')).toBe(true);
    const types = new TextDecoder().decode(packageFile.part('[Content_Types].xml'));
    expect(types).toContain('PartName="/word/header1.xml"');
    expect(types).toContain('PartName="/word/footer1.xml"');
    expect(new TextDecoder().decode(packageFile.part('word/_rels/document.xml.rels'))).toContain(
      '/header"'
    );
    const document = new TextDecoder().decode(packageFile.part('word/document.xml'));
    const headerAt = document.indexOf('<w:headerReference');
    const footerAt = document.indexOf('<w:footerReference');
    const sizeAt = document.indexOf('<w:pgSz');
    // CT_SectPr requires the references before pgSz; their order within the
    // header/footer reference group is not meaningful.
    expect(headerAt).toBeGreaterThanOrEqual(0);
    expect(footerAt).toBeGreaterThanOrEqual(0);
    expect(sizeAt).toBeGreaterThan(headerAt);
    expect(sizeAt).toBeGreaterThan(footerAt);
    expect(document.slice(headerAt, headerAt + 60)).toContain('w:type="default"');
    const header = new TextDecoder().decode(packageFile.part('word/header1.xml'));
    expect(header).toContain('<w:t xml:space="preserve">公司文件</w:t>');
    expect(header).toContain('<w:jc w:val="center"/>');
    const footer = new TextDecoder().decode(packageFile.part('word/footer1.xml'));
    expect(footer).toContain('w:instr=" PAGE "');
  });

  test('replaces an existing header part in place and removes its reference with null', () => {
    const engine = new DocxFormatEngine();
    const first = engine.apply(documentFixture(), [
      { type: 'setPageDecorations', header: { text: '第一版' } }
    ]);
    const second = engine.apply(first.document, [
      { type: 'setPageDecorations', header: { text: '第二版', align: 'right' } }
    ]);
    expect(second.metadata['decorations']).toEqual({
      header: { text: '第二版', align: 'right', pageNumbers: false },
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const packageFile = new OoxmlPackage(second.document);
    expect(packageFile.has('word/header1.xml')).toBe(true);
    expect(packageFile.has('word/header2.xml')).toBe(false);
    const removed = engine.apply(second.document, [
      { type: 'setPageDecorations', header: null, footer: { pageNumbers: true } }
    ]);
    expect(removed.metadata['decorations']).toEqual({
      header: null,
      footer: { text: '', align: 'left', pageNumbers: true },
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const removedDocument = new TextDecoder().decode(
      new OoxmlPackage(removed.document).part('word/document.xml')
    );
    expect(removedDocument).not.toContain('<w:headerReference');
    expect(removedDocument).toContain('<w:footerReference');
    // The orphaned part stays in the package (data preservation); Word
    // ignores parts no reference points at.
    expect(new OoxmlPackage(removed.document).has('word/header1.xml')).toBe(true);
  });

  test('rejects malformed decoration specs', () => {
    const engine = new DocxFormatEngine();
    expect(() =>
      engine.apply(documentFixture(), [{ type: 'setPageDecorations', header: {} }])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [
        { type: 'setPageDecorations', header: { text: 'a'.repeat(201) } }
      ])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [{ type: 'setPageDecorations', footer: '页脚' }])
    ).toThrow(/invalid/);
    expect(() => engine.apply(documentFixture(), [{ type: 'setPageDecorations' }])).toThrow(
      /invalid/
    );
    expect(() =>
      engine.apply(documentFixture(), [
        // The switch must be a real boolean, never a truthy string.
        { type: 'setPageDecorations', differentFirstPage: 'yes' }
      ])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [{ type: 'setPageDecorations', firstHeader: 3 }])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [
        // Same boolean rule for the settings.xml-level switch.
        { type: 'setPageDecorations', evenAndOddHeaders: 'yes' }
      ])
    ).toThrow(/invalid/);
    expect(() =>
      engine.apply(documentFixture(), [{ type: 'setPageDecorations', evenHeader: 3 }])
    ).toThrow(/invalid/);
  });

  test('different first page allocates titlePg and first references without touching defaults', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉', align: 'center' },
        footer: { pageNumbers: true },
        differentFirstPage: true,
        firstHeader: { text: '首页页眉', align: 'right' },
        firstFooter: { text: '首页页脚' }
      }
    ]);
    expect(result.metadata['decorations']).toEqual({
      header: { text: '默认页眉', align: 'center', pageNumbers: false },
      footer: { text: '', align: 'left', pageNumbers: true },
      firstHeader: { text: '首页页眉', align: 'right', pageNumbers: false },
      firstFooter: { text: '首页页脚', align: 'left', pageNumbers: false },
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: true,
      evenAndOddHeaders: false
    });
    const packageFile = new OoxmlPackage(result.document);
    // default and first live in separate parts with separate references.
    expect(packageFile.has('word/header1.xml')).toBe(true);
    expect(packageFile.has('word/header2.xml')).toBe(true);
    expect(packageFile.has('word/footer1.xml')).toBe(true);
    expect(packageFile.has('word/footer2.xml')).toBe(true);
    const document = new TextDecoder().decode(packageFile.part('word/document.xml'));
    expect(document).toContain('<w:titlePg/>');
    const firstRef = document.indexOf('w:type="first"');
    const titleAt = document.indexOf('<w:titlePg/>');
    const sizeAt = document.indexOf('<w:pgSz');
    expect(firstRef).toBeGreaterThanOrEqual(0);
    // CT_SectPr: references open the section, titlePg sits after pgSz/pgMar.
    expect(sizeAt).toBeGreaterThan(firstRef);
    expect(titleAt).toBeGreaterThan(sizeAt);
    const firstHeader = new TextDecoder().decode(packageFile.part('word/header2.xml'));
    expect(firstHeader).toContain('首页页眉');
    expect(firstHeader).toContain('<w:jc w:val="right"/>');
  });

  test('turning differentFirstPage off keeps the first parts and reads back as off', () => {
    const engine = new DocxFormatEngine();
    const first = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        differentFirstPage: true,
        firstHeader: { text: '首页页眉' }
      }
    ]);
    expect((first.metadata['decorations'] as Record<string, unknown>)['differentFirstPage']).toBe(
      true
    );
    const off = engine.apply(first.document, [
      { type: 'setPageDecorations', differentFirstPage: false }
    ]);
    expect(off.metadata['decorations']).toEqual({
      header: null,
      footer: null,
      firstHeader: { text: '首页页眉', align: 'left', pageNumbers: false },
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      // The switch is off but the first content survives — flipping it back
      // on restores the exact same parts.
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const document = new TextDecoder().decode(
      new OoxmlPackage(off.document).part('word/document.xml')
    );
    expect(document).not.toContain('<w:titlePg/>');
    expect(document).toContain('w:type="first"');
    expect(new OoxmlPackage(off.document).has('word/header1.xml')).toBe(true);
  });

  test('clearing a first reference with null leaves defaults untouched', () => {
    const engine = new DocxFormatEngine();
    const setup = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉' },
        firstHeader: { text: '首页页眉' }
      }
    ]);
    const cleared = engine.apply(setup.document, [
      { type: 'setPageDecorations', firstHeader: null }
    ]);
    expect(cleared.metadata['decorations']).toEqual({
      header: { text: '默认页眉', align: 'left', pageNumbers: false },
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const document = new TextDecoder().decode(
      new OoxmlPackage(cleared.document).part('word/document.xml')
    );
    expect(document.match(/w:type="first"/g)).toBe(null);
    expect(document).toContain('w:type="default"');
    expect(new OoxmlPackage(cleared.document).has('word/header2.xml')).toBe(true);
  });

  test('even and odd headers lazily create settings.xml and even references', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉', align: 'center' },
        evenAndOddHeaders: true,
        evenHeader: { text: '偶数页页眉', align: 'right' },
        evenFooter: { text: '偶数页页脚', pageNumbers: true }
      }
    ]);
    expect(result.metadata['decorations']).toEqual({
      header: { text: '默认页眉', align: 'center', pageNumbers: false },
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: { text: '偶数页页眉', align: 'right', pageNumbers: false },
      evenFooter: { text: '偶数页页脚', align: 'left', pageNumbers: true },
      differentFirstPage: false,
      evenAndOddHeaders: true
    });
    const packageFile = new OoxmlPackage(result.document);
    // Composed packages ship no settings.xml: the toggle lazily creates the
    // part plus its relationship and Content-Types override.
    expect(packageFile.has('word/settings.xml')).toBe(true);
    const settings = new TextDecoder().decode(packageFile.part('word/settings.xml'));
    expect(settings).toContain('<w:evenAndOddHeaders/>');
    const document = new TextDecoder().decode(packageFile.part('word/document.xml'));
    expect(document).toContain('w:type="even"');
    // default and even live in separate parts; the footer serial is scoped
    // by kind, so the even footer takes footer1 when no default footer exists.
    expect(new TextDecoder().decode(packageFile.part('word/header2.xml'))).toContain('偶数页页眉');
    expect(new TextDecoder().decode(packageFile.part('word/footer1.xml'))).toContain(
      'w:instr=" PAGE "'
    );
    expect(packageFile.has('word/footer2.xml')).toBe(false);
    const relations = new TextDecoder().decode(packageFile.part('word/_rels/document.xml.rels'));
    expect(relations).toContain(`${WORD_REL}/settings"`);
    expect(new TextDecoder().decode(packageFile.part('[Content_Types].xml'))).toContain(
      'PartName="/word/settings.xml"'
    );
  });

  test('inserts evenAndOddHeaders at its CT_Settings position and removes it on toggle-off', () => {
    const engine = new DocxFormatEngine();
    // A realistic settings.xml: defaultTabStop precedes evenAndOddHeaders,
    // characterSpacingControl and compat follow it.
    const document = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="${WORD}"><w:body>
  <w:p><w:r><w:t>Body</w:t></w:r></w:p>
</w:body></w:document>`;
    const fixture = zipFromParts({
      '[Content_Types].xml': contentTypes(),
      'word/_rels/document.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}">` +
          `<Relationship Id="rId1" Type="${WORD_REL}/officeDocument" Target="document.xml"/>` +
          `<Relationship Id="rId2" Type="${WORD_REL}/settings" Target="settings.xml"/>` +
          '</Relationships>'
      ),
      'word/document.xml': bytes(document),
      'word/settings.xml': bytes(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<w:settings xmlns:w="${WORD}">` +
          '<w:defaultTabStop w:val="420"/>' +
          '<w:characterSpacingControl w:val="compressPunctuation"/>' +
          '<w:compat/>' +
          '</w:settings>'
      )
    });
    const on = engine.apply(fixture, [{ type: 'setPageDecorations', evenAndOddHeaders: true }]);
    const settingsOn = new TextDecoder().decode(
      new OoxmlPackage(on.document).part('word/settings.xml')
    );
    const toggleAt = settingsOn.indexOf('<w:evenAndOddHeaders/>');
    const tabAt = settingsOn.indexOf('<w:defaultTabStop');
    const spacingAt = settingsOn.indexOf('<w:characterSpacingControl');
    expect(toggleAt).toBeGreaterThan(tabAt);
    expect(spacingAt).toBeGreaterThan(toggleAt);
    const off = engine.apply(on.document, [
      { type: 'setPageDecorations', evenAndOddHeaders: false }
    ]);
    expect((off.metadata['decorations'] as Record<string, unknown>)['evenAndOddHeaders']).toBe(
      false
    );
    const settingsOff = new TextDecoder().decode(
      new OoxmlPackage(off.document).part('word/settings.xml')
    );
    expect(settingsOff).not.toContain('evenAndOddHeaders');
    // The rest of the settings part survives the byte patch untouched.
    expect(settingsOff).toContain('<w:defaultTabStop w:val="420"/>');
    expect(settingsOff).toContain('<w:compat/>');
  });

  test('turning even and odd off keeps the even parts and reads back as off', () => {
    const engine = new DocxFormatEngine();
    const setup = engine.apply(documentFixture(), [
      {
        type: 'setPageDecorations',
        evenAndOddHeaders: true,
        evenHeader: { text: '偶数页页眉' }
      }
    ]);
    expect((setup.metadata['decorations'] as Record<string, unknown>)['evenAndOddHeaders']).toBe(
      true
    );
    const off = engine.apply(setup.document, [
      { type: 'setPageDecorations', evenAndOddHeaders: false }
    ]);
    expect(off.metadata['decorations']).toEqual({
      header: null,
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: { text: '偶数页页眉', align: 'left', pageNumbers: false },
      // The switch is off but the even content survives — flipping it back
      // on restores the exact same parts, mirroring the first-page switch.
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const document = new TextDecoder().decode(
      new OoxmlPackage(off.document).part('word/document.xml')
    );
    expect(document).toContain('w:type="even"');
    expect(new OoxmlPackage(off.document).has('word/header1.xml')).toBe(true);
    expect(new OoxmlPackage(off.document).has('word/settings.xml')).toBe(true);
  });
});

describe('Word paragraph lists (W-04)', () => {
  function listFixture(): Uint8Array {
    const document = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="${WORD}"><w:body>
  <w:p><w:r><w:t>One</w:t></w:r></w:p>
  <w:p><w:r><w:t>Two</w:t></w:r></w:p>
  <w:p><w:r><w:t>Gap</w:t></w:r></w:p>
  <w:p><w:r><w:t>Three</w:t></w:r></w:p>
</w:body></w:document>`;
    return zipFromParts({
      '[Content_Types].xml': contentTypes(),
      'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
      'word/document.xml': bytes(document)
    });
  }
  const listOf = (source: Uint8Array, blockId: string) =>
    ((
      new DocxFormatEngine().inspect(source).metadata['blocks'] as Array<Record<string, unknown>>
    ).find((block) => block['blockId'] === blockId) ?? {})['list'];

  test('numbers decimal list paragraphs continuously across a non-list gap', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'decimal' },
      { type: 'setParagraphList', blockId: 'p2', list: 'decimal' },
      { type: 'setParagraphList', blockId: 'p4', list: 'decimal' }
    ]);
    expect(listOf(result.document, 'p1')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 0
    });
    expect(listOf(result.document, 'p2')).toEqual({
      kind: 'decimal',
      marker: '2.',
      number: 2,
      level: 0
    });
    // p3 stays outside the list and must not consume a number.
    expect(listOf(result.document, 'p3')).toBeUndefined();
    expect(listOf(result.document, 'p4')).toEqual({
      kind: 'decimal',
      marker: '3.',
      number: 3,
      level: 0
    });
    const numbering = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/numbering.xml')
    );
    expect(numbering).toContain('w:numFmt w:val="decimal"');
    expect(numbering).toContain('<w:num w:numId="1">');
    const content = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('[Content_Types].xml')
    );
    expect(content).toContain('wordprocessingml.numbering+xml');
    const relations = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/_rels/document.xml.rels')
    );
    expect(relations).toContain('/numbering"');
  });

  test('marks bullet paragraphs and removes list membership with none', () => {
    const engine = new DocxFormatEngine();
    const bulleted = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'bullet' }
    ]);
    expect(listOf(bulleted.document, 'p1')).toEqual({ kind: 'bullet', marker: '•', level: 0 });
    expect(
      new TextDecoder().decode(new OoxmlPackage(bulleted.document).part('word/numbering.xml'))
    ).toContain('w:numFmt w:val="bullet"');
    const cleared = engine.apply(bulleted.document, [
      { type: 'setParagraphList', blockId: 'p1', list: 'none' }
    ]);
    expect(listOf(cleared.document, 'p1')).toBeUndefined();
    const documentXml = new TextDecoder().decode(
      new OoxmlPackage(cleared.document).part('word/document.xml')
    );
    expect(documentXml).not.toContain('<w:numPr>');
    // Removing the last reference keeps the shared definitions; Word tolerates
    // unreferenced numbering and repeated saves reuse them.
    expect(new OoxmlPackage(cleared.document).has('word/numbering.xml')).toBe(true);
  });

  test('reuses existing numbering definitions so repeated saves stay idempotent', () => {
    const engine = new DocxFormatEngine();
    const first = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'decimal' }
    ]);
    const numberingFirst = new TextDecoder().decode(
      new OoxmlPackage(first.document).part('word/numbering.xml')
    );
    expect((numberingFirst.match(/<w:abstractNum /g) ?? []).length).toBe(1);
    expect((numberingFirst.match(/<w:num w:numId=/g) ?? []).length).toBe(1);
    const second = engine.apply(first.document, [
      { type: 'setParagraphList', blockId: 'p3', list: 'decimal' }
    ]);
    const numberingSecond = new TextDecoder().decode(
      new OoxmlPackage(second.document).part('word/numbering.xml')
    );
    expect((numberingSecond.match(/<w:abstractNum /g) ?? []).length).toBe(1);
    expect((numberingSecond.match(/<w:num w:numId=/g) ?? []).length).toBe(1);
    // p3 joins the same sequence as p1: markers stay continuous.
    expect(listOf(second.document, 'p1')).toMatchObject({ marker: '1.', number: 1 });
    expect(listOf(second.document, 'p3')).toMatchObject({ marker: '2.', number: 2 });
  });

  test('keeps numbering through export and rejects invalid list values', () => {
    const engine = new DocxFormatEngine();
    const listed = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p2', list: 'decimal' }
    ]);
    const exported = engine.export(listed.document);
    expect(exported.document).toBe(listed.document);
    expect(listOf(exported.document, 'p2')).toMatchObject({ kind: 'decimal', marker: '1.' });
    expect(() =>
      engine.apply(listFixture(), [
        // @ts-expect-error invalid list value must be rejected before formatting
        { type: 'setParagraphList', blockId: 'p1', list: 'upperRoman' }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(listFixture(), [
        // @ts-expect-error level beyond Word's ilvl 0–8 range is rejected
        { type: 'setParagraphList', blockId: 'p1', list: 'bullet', level: 9 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(listFixture(), [
        // @ts-expect-error fractional levels are rejected
        { type: 'setParagraphList', blockId: 'p1', list: 'bullet', level: 1.5 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(listFixture(), [
        // @ts-expect-error clearing a list cannot carry a level
        { type: 'setParagraphList', blockId: 'p1', list: 'none', level: 1 }
      ])
    ).toThrow();
  });

  test('numbers multilevel decimal lists with per-level counters and nine-level definitions', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'decimal' },
      // p2/p4 deepen to level 1 across the p3 gap: their own sequence runs 1., 2.
      { type: 'setParagraphList', blockId: 'p2', list: 'decimal', level: 1 },
      { type: 'setParagraphList', blockId: 'p4', list: 'decimal', level: 1 }
    ]);
    expect(listOf(result.document, 'p1')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 0
    });
    expect(listOf(result.document, 'p2')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 1
    });
    expect(listOf(result.document, 'p4')).toEqual({
      kind: 'decimal',
      marker: '2.',
      number: 2,
      level: 1
    });
    const documentXml = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/document.xml')
    );
    expect(documentXml).toContain('<w:ilvl w:val="0"/>');
    expect(documentXml).toContain('<w:ilvl w:val="1"/>');
    const numbering = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/numbering.xml')
    );
    // The created sequence defines every level with its own counter text and
    // step indent, so Word renders the multilevel list as written.
    for (let level = 0; level <= 8; level += 1) {
      expect(numbering).toContain(`<w:lvl w:ilvl="${level}">`);
      expect(numbering).toContain(`<w:lvlText w:val="%${level + 1}."/>`);
      expect(numbering).toContain(`<w:ind w:left="${(level + 1) * 720}" w:hanging="360"/>`);
    }
    expect((numbering.match(/<w:abstractNum /g) ?? []).length).toBe(1);
  });

  test('restarts deeper counters when the list returns to a shallower level', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'decimal', level: 1 },
      // Dropping back to level 0 restarts the level-1 counter for later items.
      { type: 'setParagraphList', blockId: 'p2', list: 'decimal' },
      { type: 'setParagraphList', blockId: 'p3', list: 'decimal', level: 1 }
    ]);
    expect(listOf(result.document, 'p1')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 1
    });
    expect(listOf(result.document, 'p2')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 0
    });
    expect(listOf(result.document, 'p3')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 1
    });
  });

  test('marks multilevel bullets with per-level glyphs', () => {
    const engine = new DocxFormatEngine();
    const result = engine.apply(listFixture(), [
      { type: 'setParagraphList', blockId: 'p1', list: 'bullet' },
      { type: 'setParagraphList', blockId: 'p2', list: 'bullet', level: 1 },
      { type: 'setParagraphList', blockId: 'p3', list: 'bullet', level: 2 },
      // Level 3 cycles back to the first glyph, like Word's default set.
      { type: 'setParagraphList', blockId: 'p4', list: 'bullet', level: 3 }
    ]);
    expect(listOf(result.document, 'p1')).toEqual({ kind: 'bullet', marker: '•', level: 0 });
    expect(listOf(result.document, 'p2')).toEqual({ kind: 'bullet', marker: '◦', level: 1 });
    expect(listOf(result.document, 'p3')).toEqual({ kind: 'bullet', marker: '▪', level: 2 });
    expect(listOf(result.document, 'p4')).toEqual({ kind: 'bullet', marker: '•', level: 3 });
  });

  test('reuses level-0-only sequences for level-0 writes but allocates a full sequence for deeper levels', () => {
    const engine = new DocxFormatEngine();
    const NUMBERING_REL = `${WORD}/numbering`;
    // A part whose decimal sequence defines only ilvl 0, like an imported
    // document or a pre-multilevel save; it must stay untouched.
    const shallow = zipFromParts({
      '[Content_Types].xml': contentTypes(),
      'word/_rels/document.xml.rels': bytes(
        `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rIdOfficeNumbering1" Type="${NUMBERING_REL}" Target="numbering.xml"/></Relationships>`
      ),
      'word/numbering.xml': bytes(
        `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${WORD}">` +
          '<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/>' +
          '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/></w:lvl>' +
          '</w:abstractNum>' +
          '<w:num w:numId="4"><w:abstractNumId w:val="7"/></w:num></w:numbering>'
      ),
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body>` +
          '<w:p><w:r><w:t>One</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>Two</w:t></w:r></w:p>' +
          '</w:body></w:document>'
      )
    });
    const levelZero = engine.apply(shallow, [
      { type: 'setParagraphList', blockId: 'p1', list: 'decimal' }
    ]);
    const zeroNumbering = new TextDecoder().decode(
      new OoxmlPackage(levelZero.document).part('word/numbering.xml')
    );
    expect((zeroNumbering.match(/<w:abstractNum /g) ?? []).length).toBe(1);
    expect(
      new TextDecoder().decode(new OoxmlPackage(levelZero.document).part('word/document.xml'))
    ).toContain('<w:numId w:val="4"/>');
    const deeper = engine.apply(levelZero.document, [
      { type: 'setParagraphList', blockId: 'p2', list: 'decimal', level: 1 }
    ]);
    const deepNumbering = new TextDecoder().decode(
      new OoxmlPackage(deeper.document).part('word/numbering.xml')
    );
    expect((deepNumbering.match(/<w:abstractNum /g) ?? []).length).toBe(2);
    const deepDocument = new TextDecoder().decode(
      new OoxmlPackage(deeper.document).part('word/document.xml')
    );
    expect(deepDocument).toContain('<w:numId w:val="1"/>');
    expect(deepNumbering).toContain('<w:abstractNum w:abstractNumId="1">');
    for (let level = 0; level <= 8; level += 1)
      expect(deepNumbering).toContain(`<w:lvl w:ilvl="${level}">`);
    // The shallow sequence still numbers p1; the new sequence numbers p2 from 1.
    expect(listOf(deeper.document, 'p1')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 0
    });
    expect(listOf(deeper.document, 'p2')).toEqual({
      kind: 'decimal',
      marker: '1.',
      number: 1,
      level: 1
    });
  });

  test('parses and writes left indent in character units', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      '[Content_Types].xml': contentTypes(),
      'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:p><w:pPr><w:ind w:leftChars="150"/></w:pPr><w:r><w:t>Indented</w:t></w:r></w:p></w:body></w:document>`
      )
    });
    const parsed = engine.inspect(source).metadata;
    expect((parsed['blocks'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      format: { indentLeftChars: 1.5 }
    });
    const edited = engine.apply(listFixture(), [
      { type: 'setParagraphStyle', blockId: 'p2', indentLeftChars: 2 }
    ]);
    expect(
      (edited.metadata['blocks'] as Array<Record<string, unknown>>).find(
        (block) => block['blockId'] === 'p2'
      )
    ).toMatchObject({ format: { indentLeftChars: 2 } });
    expect(
      new TextDecoder().decode(new OoxmlPackage(edited.document).part('word/document.xml'))
    ).toContain('w:leftChars="200"');
    expect(() =>
      engine.apply(listFixture(), [
        { type: 'setParagraphStyle', blockId: 'p2', indentLeftChars: 11 }
      ])
    ).toThrow();
  });
});

/** A 2×2 table with committed text in the first column, built through the
 * public insertTable + setTextBody path the client uses. */
function tableFixture(): { engine: DocxFormatEngine; document: Uint8Array } {
  const engine = new DocxFormatEngine();
  const document = zipFromParts({
    '[Content_Types].xml': contentTypes(),
    'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
    'word/document.xml': bytes(
      `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>表格前</w:t></w:r></w:p></w:body></w:document>`
    )
  });
  const created = engine.apply(document, [{ type: 'insertTable', rows: 2, columns: 2 }]);
  const cells = (created.metadata['blocks'] as Array<Record<string, unknown>>).filter(
    (block) => block['type'] === 'cell'
  );
  const ids = cells.map((block) => String(block['blockId']));
  const filled = engine.apply(created.document, [
    { type: 'setTextBody', blockId: ids[0]!, text: '甲' },
    { type: 'setTextBody', blockId: ids[2]!, text: '乙' }
  ]);
  return { engine, document: filled.document };
}
const blocksOf = (engine: DocxFormatEngine, document: Uint8Array) =>
  engine.inspect(document).metadata['blocks'] as Array<Record<string, unknown>>;

describe('Word table structure edits (W-05)', () => {
  test('inserts a row at a position or at the end, keeping committed cells', () => {
    const { engine, document } = tableFixture();
    const before = blocksOf(engine, document);
    const ids = before
      .filter((block) => block['type'] === 'cell')
      .map((block) => String(block['blockId']));
    const middle = engine.apply(document, [{ type: 'insertTableRow', tableId: 't1', atRow: 1 }]);
    const after = blocksOf(engine, middle.document);
    const table = after.find((block) => block['blockId'] === 't1')!;
    expect(table).toMatchObject({ type: 'table', rows: 3, columns: 2 });
    // Committed text survives with the same blockIds; the new row is empty.
    expect(after.find((block) => block['blockId'] === ids[0])).toMatchObject({
      text: '甲',
      row: 0,
      column: 0
    });
    expect(after.find((block) => block['blockId'] === ids[2])).toMatchObject({
      text: '乙',
      row: 2,
      column: 0
    });
    const inserted = after.filter((block) => block['type'] === 'cell' && block['row'] === 1);
    expect(inserted).toHaveLength(2);
    expect(inserted.every((block) => block['text'] === '' && block['editable'] === true)).toBe(
      true
    );
    // Default position appends after the last row.
    const appended = engine.apply(middle.document, [{ type: 'insertTableRow', tableId: 't1' }]);
    expect(
      blocksOf(engine, appended.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rows: 4, columns: 2 });
  });

  test('deletes a row but never the last one, and refuses unknown tables', () => {
    const { engine, document } = tableFixture();
    const deleted = engine.apply(document, [{ type: 'deleteTableRow', tableId: 't1', row: 0 }]);
    const after = blocksOf(engine, deleted.document);
    expect(after.find((block) => block['blockId'] === 't1')).toMatchObject({ rows: 1, columns: 2 });
    expect(after.some((block) => block['text'] === '甲')).toBe(false);
    expect(after.find((block) => block['text'] === '乙')).toMatchObject({ row: 0, column: 0 });
    expect(() =>
      engine.apply(deleted.document, [{ type: 'deleteTableRow', tableId: 't1', row: 0 }])
    ).toThrow(/retain a row/);
    expect(() =>
      engine.apply(document, [{ type: 'deleteTableRow', tableId: 't9', row: 0 }])
    ).toThrow();
  });

  test('inserts and deletes columns through the grid', () => {
    const { engine, document } = tableFixture();
    const widened = engine.apply(document, [
      { type: 'insertTableColumn', tableId: 't1', atColumn: 1 }
    ]);
    const after = blocksOf(engine, widened.document);
    expect(after.find((block) => block['blockId'] === 't1')).toMatchObject({ rows: 2, columns: 3 });
    expect(after.find((block) => block['text'] === '甲')).toMatchObject({ row: 0, column: 0 });
    const inserted = after.filter((block) => block['type'] === 'cell' && block['column'] === 1);
    expect(inserted).toHaveLength(2);
    expect(inserted.every((block) => block['text'] === '')).toBe(true);
    const grid = new TextDecoder()
      .decode(new OoxmlPackage(widened.document).part('word/document.xml'))
      .match(/<w:gridCol [^>]*/g)!;
    expect(grid).toHaveLength(3);
    const narrowed = engine.apply(widened.document, [
      { type: 'deleteTableColumn', tableId: 't1', column: 1 }
    ]);
    expect(
      blocksOf(engine, narrowed.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rows: 2, columns: 2 });
    const single = engine.apply(narrowed.document, [
      { type: 'deleteTableColumn', tableId: 't1', column: 1 }
    ]);
    expect(
      blocksOf(engine, single.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rows: 2, columns: 1 });
    expect(() =>
      engine.apply(single.document, [{ type: 'deleteTableColumn', tableId: 't1', column: 0 }])
    ).toThrow(/retain a column/);
  });

  test('refuses column edits on merged or irregular grids instead of corrupting them', () => {
    const engine = new DocxFormatEngine();
    const source = zipFromParts({
      '[Content_Types].xml': contentTypes(),
      'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
      'word/document.xml': bytes(
        `<w:document xmlns:w="${WORD}"><w:body><w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
          `<w:tr><w:tc><w:tcPr><w:tcW w:w="8000" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p/></w:tc></w:tr>` +
          `<w:tr><w:tc><w:tcPr/></w:tc><w:tc><w:tcPr/></w:tc></w:tr></w:tbl></w:body></w:document>`
      )
    });
    expect(() =>
      engine.apply(source, [{ type: 'insertTableColumn', tableId: 't1', atColumn: 0 }])
    ).toThrow(/merged or irregular/);
    expect(() =>
      engine.apply(source, [{ type: 'deleteTableColumn', tableId: 't1', column: 0 }])
    ).toThrow(/merged or irregular/);
  });

  test('validates table structure commands before touching the document', () => {
    const { engine, document } = tableFixture();
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error unknown keys are rejected
        { type: 'insertTableRow', tableId: 't1', atRow: 0, row: 0 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [{ type: 'insertTableRow', tableId: 't1', atRow: -1 }])
    ).toThrow();
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error row is required for deletes
        { type: 'deleteTableRow', tableId: 't1' }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error table ids must address a real table
        { type: 'deleteTableColumn', tableId: 'p1', column: 0 }
      ])
    ).toThrow();
  });
});

describe('Word table sizing and merged views (W-05)', () => {
  /** Hand-written table documents exercising merge markup our own commands
   * cannot produce yet: gridSpan and vMerge. */
  function mergedFixture(body: string): { engine: DocxFormatEngine; document: Uint8Array } {
    return {
      engine: new DocxFormatEngine(),
      document: zipFromParts({
        '[Content_Types].xml': contentTypes(),
        'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
        'word/document.xml': bytes(
          `<w:document xmlns:w="${WORD}"><w:body>${body}</w:body></w:document>`
        )
      })
    };
  }
  const xmlOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/document.xml'));
  const tc = (tcPr: string, text: string): string =>
    `<w:tc><w:tcPr>${tcPr}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

  test('sets a column width through the grid and every cell', () => {
    const { engine, document } = tableFixture();
    const before = blocksOf(engine, document).find((block) => block['blockId'] === 't1')!;
    const sized = engine.apply(document, [
      { type: 'setColumnWidth', tableId: 't1', column: 0, widthDxa: 2400 }
    ]);
    expect(
      blocksOf(engine, sized.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ columnWidths: [2400, (before['columnWidths'] as number[])[1]] });
    // gridCol + one tcW per row all carry the new width.
    expect(xmlOf(sized.document).match(/w:w="2400"/g)).toHaveLength(3);
    // Setting the other column leaves the first untouched.
    const second = engine.apply(sized.document, [
      { type: 'setColumnWidth', tableId: 't1', column: 1, widthDxa: 3600 }
    ]);
    expect(
      blocksOf(engine, second.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ columnWidths: [2400, 3600] });
  });

  test('validates sizing commands and refuses widths on merged grids', () => {
    const { engine, document } = tableFixture();
    expect(() =>
      engine.apply(document, [{ type: 'setColumnWidth', tableId: 't1', column: 0, widthDxa: 99 }])
    ).toThrow();
    expect(() =>
      engine.apply(document, [
        { type: 'setColumnWidth', tableId: 't1', column: 0, widthDxa: 31681 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error unknown keys are rejected
        { type: 'setRowHeight', tableId: 't1', row: 0, heightDxa: 600, column: 0 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [{ type: 'setRowHeight', tableId: 't1', row: 5, heightDxa: 600 }])
    ).toThrow();
    const merged = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:tcW w:w="8000" w:type="dxa"/><w:gridSpan w:val="2"/>', '横')}</w:tr>` +
        `<w:tr>${tc('<w:tcW w:w="4000" w:type="dxa"/>', '甲')}${tc('<w:tcW w:w="4000" w:type="dxa"/>', '乙')}</w:tr></w:tbl>`
    );
    expect(() =>
      merged.engine.apply(merged.document, [
        { type: 'setColumnWidth', tableId: 't1', column: 0, widthDxa: 2400 }
      ])
    ).toThrow(/merged or irregular/);
  });

  test('sets row heights as atLeast and stays safe on merged tables', () => {
    const { engine, document } = tableFixture();
    const sized = engine.apply(document, [
      { type: 'setRowHeight', tableId: 't1', row: 1, heightDxa: 600 }
    ]);
    expect(xmlOf(sized.document)).toContain('<w:trHeight w:val="600" w:hRule="atLeast"/>');
    expect(
      blocksOf(engine, sized.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rowHeights: [null, 600] });
    // Re-sizing replaces instead of duplicating.
    const resized = engine.apply(sized.document, [
      { type: 'setRowHeight', tableId: 't1', row: 1, heightDxa: 800 }
    ]);
    expect(xmlOf(resized.document).match(/<w:trHeight/g)).toHaveLength(1);
    expect(
      blocksOf(engine, resized.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rowHeights: [null, 800] });
    // Height touches no cell structure, so vertically merged tables allow it.
    const merged = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:vMerge w:val="restart"/>', '上')}${tc('', '甲')}</w:tr>` +
        `<w:tr>${tc('<w:vMerge/>', '')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    const tall = merged.engine.apply(merged.document, [
      { type: 'setRowHeight', tableId: 't1', row: 0, heightDxa: 600 }
    ]);
    expect(xmlOf(tall.document)).toContain('<w:trHeight w:val="600" w:hRule="atLeast"/>');
    expect(xmlOf(tall.document)).toContain('<w:vMerge w:val="restart"/>');
    expect(xmlOf(tall.document)).toContain('<w:vMerge/>');
  });

  test('reports merged cells with true grid coordinates and spans', () => {
    const spanned = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>` +
        `<w:tr>${tc('', '甲')}${tc('<w:gridSpan w:val="2"/>', '横并')}</w:tr>` +
        `<w:tr>${tc('', '丙')}${tc('', '丁')}${tc('', '戊')}</w:tr></w:tbl>`
    );
    const spanBlocks = blocksOf(spanned.engine, spanned.document);
    expect(spanBlocks.find((block) => block['text'] === '横并')).toMatchObject({
      type: 'cell',
      row: 0,
      column: 1,
      columnSpan: 2
    });
    // The second row's cells sit at true grid columns, not tc indexes.
    expect(spanBlocks.find((block) => block['text'] === '戊')).toMatchObject({ row: 1, column: 2 });
    expect(spanBlocks.find((block) => block['blockId'] === 't1')).toMatchObject({
      rows: 2,
      columns: 3
    });
    const vmerged = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:vMerge w:val="restart"/>', '上')}${tc('', '甲')}</w:tr>` +
        `<w:tr>${tc('<w:vMerge/>', '下余')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    const vBlocks = blocksOf(vmerged.engine, vmerged.document);
    expect(vBlocks.find((block) => block['text'] === '上')).toMatchObject({
      row: 0,
      column: 0,
      rowSpan: 2
    });
    expect(vBlocks.find((block) => block['text'] === '下余')).toMatchObject({
      row: 1,
      column: 0,
      continuation: true
    });
    expect(vBlocks.find((block) => block['text'] === '乙')).toMatchObject({ row: 1, column: 1 });
  });

  test('refuses structural edits on vertically merged tables', () => {
    // tc counts match the grid here, so only the vMerge awareness catches it.
    const { engine, document } = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:vMerge w:val="restart"/>', '上')}${tc('', '甲')}</w:tr>` +
        `<w:tr>${tc('<w:vMerge/>', '')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    expect(() =>
      engine.apply(document, [{ type: 'insertTableRow', tableId: 't1', atRow: 1 }])
    ).toThrow(/merged or irregular/);
    expect(() =>
      engine.apply(document, [{ type: 'deleteTableRow', tableId: 't1', row: 0 }])
    ).toThrow(/merged or irregular/);
    expect(() =>
      engine.apply(document, [{ type: 'deleteTableColumn', tableId: 't1', column: 0 }])
    ).toThrow(/merged or irregular/);
  });
});

describe('Word table cell merge and split (W-05)', () => {
  /** Hand-written table documents exercising merge markup our own commands
   * cannot produce yet: gridSpan and vMerge. */
  function mergedFixture(body: string): { engine: DocxFormatEngine; document: Uint8Array } {
    return {
      engine: new DocxFormatEngine(),
      document: zipFromParts({
        '[Content_Types].xml': contentTypes(),
        'word/_rels/document.xml.rels': bytes(`<Relationships xmlns="${PACKAGE_REL}"/>`),
        'word/document.xml': bytes(
          `<w:document xmlns:w="${WORD}"><w:body>${body}</w:body></w:document>`
        )
      })
    };
  }
  const xmlOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/document.xml'));
  const tc = (tcPr: string, text: string): string =>
    `<w:tc><w:tcPr>${tcPr}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

  test('merges cells horizontally, moving paragraphs into the surviving cell', () => {
    const { engine, document } = tableFixture();
    const before = blocksOf(engine, document);
    const ids = before.filter((block) => block['type'] === 'cell').map((b) => String(b['blockId']));
    const filled = engine.apply(document, [{ type: 'setTextBody', blockId: ids[1]!, text: '丙' }]);
    const merged = engine.apply(filled.document, [
      { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 1 }
    ]);
    const after = blocksOf(engine, merged.document);
    const keep = after.find((block) => block['blockId'] === ids[0])!;
    expect(keep).toMatchObject({ type: 'cell', row: 0, column: 0, columnSpan: 2 });
    expect(String(keep['text'])).toBe('甲');
    // The absorbed paragraph moved, byte-copied, into the surviving cell.
    expect(after.find((block) => block['blockId'] === ids[1])).toMatchObject({
      type: 'cell',
      row: 0,
      column: 0,
      columnSpan: 2,
      text: '丙'
    });
    // One physical cell remains in row 0: both its paragraphs sit at (0,0).
    expect(after.filter((block) => block['type'] === 'cell' && block['row'] === 0)).toHaveLength(2);
    expect(
      after
        .filter((block) => block['type'] === 'cell' && block['row'] === 0)
        .every((block) => block['column'] === 0)
    ).toBe(true);
    // tcPr keeps schema order: tcW then gridSpan, and the width sums columns.
    const xml = xmlOf(merged.document);
    expect(xml).toContain('<w:gridSpan w:val="2"/>');
    expect(xml).toMatch(/<w:tcW w:w="8306" w:type="dxa"\/><w:gridSpan w:val="2"\/>/);
    // The merged grid now refuses structural edits.
    expect(() =>
      engine.apply(merged.document, [{ type: 'insertTableRow', tableId: 't1', atRow: 1 }])
    ).toThrow(/merged or irregular/);
  });

  test('merges cells vertically, keeping each row content in place', () => {
    const { engine, document } = tableFixture();
    const merged = engine.apply(document, [
      { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 1, toColumn: 0 }
    ]);
    const after = blocksOf(engine, merged.document);
    expect(after.find((block) => block['text'] === '甲')).toMatchObject({
      row: 0,
      column: 0,
      rowSpan: 2
    });
    expect(after.find((block) => block['text'] === '乙')).toMatchObject({
      row: 1,
      column: 0,
      continuation: true
    });
    // Vertical merges move no paragraphs: both rows keep their own cells.
    const xml = xmlOf(merged.document);
    expect(xml).toContain('<w:vMerge w:val="restart"/>');
    expect(xml).toContain('<w:vMerge/>');
    expect(xml).not.toContain('<w:gridSpan');
  });

  test('merges a rectangular region and splits it back to a regular grid', () => {
    const { engine, document } = tableFixture();
    const before = blocksOf(engine, document);
    const ids = before.filter((block) => block['type'] === 'cell').map((b) => String(b['blockId']));
    const merged = engine.apply(document, [
      { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 1, toColumn: 1 }
    ]);
    const mergedBlocks = blocksOf(engine, merged.document);
    expect(mergedBlocks.find((block) => block['blockId'] === ids[0])).toMatchObject({
      columnSpan: 2,
      rowSpan: 2
    });
    expect(mergedBlocks.find((block) => block['blockId'] === ids[2])).toMatchObject({
      continuation: true,
      columnSpan: 2
    });
    // Two physical cells remain, one per row, each holding both paragraphs.
    expect(xmlOf(merged.document).match(/<\/w:tc>/g)).toHaveLength(2);
    // Schema order across both merge dimensions.
    expect(xmlOf(merged.document)).toContain('<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>');
    // Splitting the top cell releases the whole region.
    const split = engine.apply(merged.document, [
      { type: 'splitTableCell', tableId: 't1', row: 0, column: 0 }
    ]);
    const after = blocksOf(engine, split.document);
    expect(xmlOf(split.document).match(/<\/w:tc>/g)).toHaveLength(4);
    // Row 1 holds two cells again: the kept paragraphs plus one fresh sibling.
    expect(
      after
        .filter((block) => block['type'] === 'cell' && block['row'] === 1)
        .map((block) => block['column'])
        .sort()
    ).toEqual([0, 0, 1]);
    expect(after.some((block) => block['columnSpan'] !== undefined)).toBe(false);
    expect(after.some((block) => block['continuation'] !== undefined)).toBe(false);
    expect(after.find((block) => block['blockId'] === ids[0])).toMatchObject({ text: '甲' });
    expect(after.find((block) => block['blockId'] === ids[2])).toMatchObject({ text: '乙' });
    // The freed grid accepts structural edits again.
    const grown = engine.apply(split.document, [
      { type: 'insertTableRow', tableId: 't1', atRow: 1 }
    ]);
    expect(
      blocksOf(engine, grown.document).find((block) => block['blockId'] === 't1')
    ).toMatchObject({ rows: 3, columns: 2 });
  });

  test('merges bare cells without tcPr into one valid wrapper per cell', () => {
    // Cells with no tcPr at all must not end up with two w:tcPr wrappers when
    // a merge adds both gridSpan and vMerge.
    const { engine, document } = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr>` +
        `<w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>`
    );
    const merged = engine.apply(document, [
      { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 1, toColumn: 1 }
    ]);
    const xml = xmlOf(merged.document);
    expect(xml.match(/<w:tcPr>/g)).toHaveLength(2);
    expect(xml).toContain(
      '<w:tcW w:w="8000" w:type="dxa"/><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>'
    );
    expect(xml).toContain('<w:gridSpan w:val="2"/><w:vMerge/>');
    expect(xml.match(/<\/w:tc>/g)).toHaveLength(2);
  });

  test('splits a vertical merge chain and keeps every paragraph in its own cell', () => {
    const { engine, document } = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:tcW w:w="4000" w:type="dxa"/><w:vMerge w:val="restart"/>', '上')}${tc(
          '<w:tcW w:w="4000" w:type="dxa"/>',
          '甲'
        )}</w:tr>` +
        `<w:tr>${tc('<w:tcW w:w="4000" w:type="dxa"/><w:vMerge/>', '下余')}${tc(
          '<w:tcW w:w="4000" w:type="dxa"/>',
          '乙'
        )}</w:tr></w:tbl>`
    );
    const split = engine.apply(document, [
      { type: 'splitTableCell', tableId: 't1', row: 0, column: 0 }
    ]);
    const after = blocksOf(engine, split.document);
    const top = after.find((block) => block['text'] === '上')!;
    expect(top).toMatchObject({ row: 0, column: 0 });
    expect(top['continuation']).toBeUndefined();
    expect(top['rowSpan']).toBeUndefined();
    expect(after.find((block) => block['text'] === '下余')).toMatchObject({ row: 1, column: 0 });
    expect(xmlOf(split.document)).not.toContain('<w:vMerge');
  });

  test('refuses to split cells that are not merged or not the merge top', () => {
    const { engine, document } = tableFixture();
    expect(() =>
      engine.apply(document, [{ type: 'splitTableCell', tableId: 't1', row: 0, column: 0 }])
    ).toThrow(/not merged/);
    const merged = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:vMerge w:val="restart"/>', '上')}${tc('', '甲')}</w:tr>` +
        `<w:tr>${tc('<w:vMerge/>', '')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    expect(() =>
      merged.engine.apply(merged.document, [
        { type: 'splitTableCell', tableId: 't1', row: 1, column: 0 }
      ])
    ).toThrow(/top cell/);
    expect(() =>
      merged.engine.apply(merged.document, [
        { type: 'splitTableCell', tableId: 't1', row: 5, column: 0 }
      ])
    ).toThrow(/outside the table/);
  });

  test('refuses misaligned regions, vMerge crossings, nested tables and bad input', () => {
    const spanned = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:tcW w:w="8000" w:type="dxa"/><w:gridSpan w:val="2"/>', '横')}</w:tr>` +
        `<w:tr>${tc('', '甲')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    // The region cuts through the spanned cell, not along its edge.
    expect(() =>
      spanned.engine.apply(spanned.document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 1, toRow: 1, toColumn: 1 }
      ])
    ).toThrow(/align with cell boundaries/);
    const vmerged = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr>${tc('<w:vMerge w:val="restart"/>', '上')}${tc('', '甲')}</w:tr>` +
        `<w:tr>${tc('<w:vMerge/>', '')}${tc('', '乙')}</w:tr></w:tbl>`
    );
    expect(() =>
      vmerged.engine.apply(vmerged.document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 1 }
      ])
    ).toThrow(/cannot cross an existing vertical merge/);
    const nested = mergedFixture(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
        `<w:tr><w:tc><w:tcPr/><w:p/><w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:p/></w:tc></w:tr></w:tbl></w:tc>${tc(
          '',
          '乙'
        )}</w:tr></w:tbl>`
    );
    expect(() =>
      nested.engine.apply(nested.document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 1 }
      ])
    ).toThrow(/nested table/);
    const { engine, document } = tableFixture();
    expect(() =>
      engine.apply(document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 0 }
      ])
    ).toThrow(/at least two cells/);
    expect(() =>
      engine.apply(document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 0, fromColumn: 0, toRow: 5, toColumn: 5 }
      ])
    ).toThrow(/outside the table/);
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error unknown keys are rejected
        {
          type: 'mergeTableCells',
          tableId: 't1',
          fromRow: 0,
          fromColumn: 0,
          toRow: 0,
          toColumn: 1,
          row: 0
        }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [
        { type: 'mergeTableCells', tableId: 't1', fromRow: 1, fromColumn: 0, toRow: 0, toColumn: 1 }
      ])
    ).toThrow();
    expect(() =>
      engine.apply(document, [{ type: 'splitTableCell', tableId: 't1', row: 0.5, column: 0 }])
    ).toThrow();
  });
});

describe('Word hyperlinks (W-06)', () => {
  const xmlOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/document.xml'));
  const relsOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/_rels/document.xml.rels'));
  const blockOf = (result: { metadata: { blocks: Array<Record<string, unknown>> } }, id: string) =>
    result.metadata.blocks.find((block) => block['blockId'] === id)!;

  test('inserts a link over a range, splitting the run and exposing links in inspect', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    // 'Hello\t world' — cover 'ell' (scalars 1..4) inside the first run.
    const result = engine.apply(document, [
      {
        type: 'insertHyperlink',
        blockId: 'p10',
        start: 1,
        count: 3,
        url: 'https://example.com/a?x=1&y=2'
      }
    ]);
    const xml = xmlOf(result.document);
    // The root learned an xmlns:r binding; the covered fragment is wrapped.
    expect(xml).toContain(
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    );
    expect(xml).toContain(
      '<w:hyperlink r:id="rIdOfficeLink1" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t xml:space="preserve">ell</w:t></w:r></w:hyperlink>'
    );
    // The Hyperlink character style is defined so real Office apps paint the
    // covered text as a link (batch 31 WPS verification finding).
    const styles = new TextDecoder().decode(
      new OoxmlPackage(result.document).part('word/styles.xml')
    );
    expect(styles).toContain('w:type="character" w:styleId="Hyperlink"');
    expect(styles).toContain('<w:color w:val="0563C1"/>');
    expect(styles).toContain('<w:u w:val="single"/>');
    // The surrounding run was split; the paragraph text is unchanged.
    expect(blockOf(result, 'p10')['text']).toBe('Hello\t world');
    // The rels part carries one external relationship, attribute-escaped.
    const rels = relsOf(result.document);
    expect(rels).toContain('Id="rIdOfficeLink1"');
    expect(rels).toContain('TargetMode="External"');
    expect(rels).toContain('Target="https://example.com/a?x=1&amp;y=2"');
    // inspect reports the link with scalar offsets and the resolved url.
    expect(blockOf(result, 'p10')['links']).toEqual([
      { start: 1, count: 3, url: 'https://example.com/a?x=1&y=2' }
    ]);
    // A linked paragraph is not plain-text editable and carries no run views.
    expect(blockOf(result, 'p10')['editable']).toBe(false);
    expect(blockOf(result, 'p10')['runs']).toBeUndefined();
  });

  test('links a range across two runs, preserving tabs and byte-identical fragments', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    // Cover 'o\t ' — the tail of run 1 plus the tab and space of run 2.
    const result = engine.apply(document, [
      {
        type: 'insertHyperlink',
        blockId: 'p10',
        start: 4,
        count: 3,
        url: 'mailto:someone@example.test'
      }
    ]);
    const xml = xmlOf(result.document);
    expect(xml.match(/<w:hyperlink /g)).toHaveLength(1);
    // The wrapped fragment keeps its tab element and both split runs; every
    // covered run carries the Hyperlink character style.
    expect(xml).toContain('<w:r><w:t xml:space="preserve">Hell</w:t></w:r>');
    expect(xml).toMatch(
      /<w:hyperlink r:id="rIdOfficeLink1"[^>]*><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:t xml:space="preserve">o<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:tab\/><w:t xml:space="preserve"> <\/w:t><\/w:r><\/w:hyperlink>/
    );
    expect(blockOf(result, 'p10')['text']).toBe('Hello\t world');
    expect(blockOf(result, 'p10')['links']).toEqual([
      { start: 4, count: 3, url: 'mailto:someone@example.test' }
    ]);
  });

  test('inserts two links in one transaction with distinct relationships', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const result = engine.apply(document, [
      {
        type: 'insertHyperlink',
        blockId: 'p10',
        start: 0,
        count: 2,
        url: 'https://a.example.test/'
      },
      {
        type: 'insertHyperlink',
        blockId: 'p10',
        start: 6,
        count: 5,
        url: 'https://b.example.test/'
      }
    ]);
    const xml = xmlOf(result.document);
    expect(xml.match(/<w:hyperlink /g)).toHaveLength(2);
    expect(xml).toContain('r:id="rIdOfficeLink1"');
    expect(xml).toContain('r:id="rIdOfficeLink2"');
    expect(relsOf(result.document)).toContain('Target="https://b.example.test/"');
    expect(blockOf(result, 'p10')['links']).toEqual([
      { start: 0, count: 2, url: 'https://a.example.test/' },
      { start: 6, count: 5, url: 'https://b.example.test/' }
    ]);
  });

  test('removes a link, restoring identical text and plain editability', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const linked = engine.apply(document, [
      { type: 'insertHyperlink', blockId: 'p10', start: 1, count: 3, url: 'https://example.com/' }
    ]);
    const removed = engine.apply(linked.document, [
      { type: 'removeHyperlink', blockId: 'p10', start: 2 }
    ]);
    const block = blockOf(removed, 'p10');
    expect(block['text']).toBe('Hello\t world');
    expect(block['editable']).toBe(true);
    expect(block['links']).toBeUndefined();
    expect(xmlOf(removed.document)).not.toContain('<w:hyperlink');
    // The Hyperlink character style reference left with the wrapper, so the
    // unwrapped text renders plain again.
    expect(xmlOf(removed.document)).not.toContain('w:rStyle w:val="Hyperlink"');
    // The external relationship stays behind by design: Word drops unused
    // rels itself, and the edit remains a pure document.xml patch.
    expect(relsOf(removed.document)).toContain('Target="https://example.com/"');
  });

  test('refuses unsafe schemes, oversized urls and malformed commands', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const badUrls = [
      ['javascript', 'javascript:alert(1)'],
      ['uppercase javascript', 'JAVASCRIPT:alert(1)'],
      ['data', 'data:text/html,hi'],
      ['file', 'file:///etc/passwd'],
      ['vbscript', 'vbscript:msg'],
      ['ftp', 'ftp://example.test/'],
      ['empty', ''],
      ['scheme only', 'https://'],
      ['quote', `"https://x.test/"`],
      ['angle bracket', `https://x.test/<tag>`],
      ['control char', `https://x.test/\u0007`],
      ['oversized', 'https://' + 'a'.repeat(494)]
    ] as const;
    for (const [name, url] of badUrls)
      expect(
        () =>
          engine.apply(document, [
            { type: 'insertHyperlink', blockId: 'p10', start: 0, count: 2, url }
          ]),
        `case: ${name} (${[...url].length} scalars)`
      ).toThrow(/hyperlink command is invalid/);
    expect(() =>
      engine.apply(document, [
        { type: 'insertHyperlink', blockId: 'x1', start: 0, count: 2, url: 'https://ok.test/' }
      ])
    ).toThrow(/hyperlink command is invalid/);
    expect(() =>
      engine.apply(document, [
        { type: 'insertHyperlink', blockId: 'p10', start: 0, count: 0, url: 'https://ok.test/' }
      ])
    ).toThrow(/hyperlink command is invalid/);
    expect(() =>
      engine.apply(document, [
        // @ts-expect-error unknown keys are rejected
        {
          type: 'insertHyperlink',
          blockId: 'p10',
          start: 0,
          count: 1,
          url: 'https://ok.test/',
          extra: 1
        }
      ])
    ).toThrow(/hyperlink command is invalid/);
  });

  test('refuses overlapping inserts, grapheme splits and offsets outside any link', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const linked = engine.apply(document, [
      { type: 'insertHyperlink', blockId: 'p10', start: 1, count: 3, url: 'https://example.com/' }
    ]);
    // Overlap with the existing link (1..4).
    expect(() =>
      engine.apply(linked.document, [
        { type: 'insertHyperlink', blockId: 'p10', start: 3, count: 2, url: 'https://x.test/' }
      ])
    ).toThrow(/overlaps an existing link/);
    // Touching ranges do not overlap.
    expect(() =>
      engine.apply(linked.document, [
        { type: 'insertHyperlink', blockId: 'p10', start: 4, count: 2, url: 'https://x.test/' }
      ])
    ).not.toThrow();
    // Grapheme-splitting ranges are refused, matching setRunStyle semantics:
    // a flag emoji is two scalars forming one grapheme.
    const emojiDocument = engine.apply(document, [
      { type: 'setTextBody', blockId: 'p10', text: 'a🇨🇳b' }
    ]).document;
    expect(() =>
      engine.apply(emojiDocument, [
        { type: 'insertHyperlink', blockId: 'p10', start: 1, count: 1, url: 'https://x.test/' }
      ])
    ).toThrow(/splits a grapheme/);
    // removeHyperlink addresses the link containing the offset.
    expect(() =>
      engine.apply(linked.document, [{ type: 'removeHyperlink', blockId: 'p10', start: 9 }])
    ).toThrow(/not inside a link/);
    // Text edits on a linked paragraph are still refused.
    expect(() =>
      engine.apply(linked.document, [{ type: 'setTextBody', blockId: 'p10', text: 'nope' }])
    ).toThrow(/fields, links or embedded objects/);
  });

  test('round-trips a link through export and a fresh inspect of the saved package', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const linked = engine.apply(document, [
      {
        type: 'insertHyperlink',
        blockId: 'p10',
        start: 6,
        count: 5,
        url: 'https://example.com/docs'
      }
    ]);
    const exported = engine.export(linked.document);
    expect(exported.document).toBe(linked.document);
    const reInspected = new DocxFormatEngine().inspect(exported.document);
    expect(blockOf(reInspected, 'p10')['links']).toEqual([
      { start: 6, count: 5, url: 'https://example.com/docs' }
    ]);
    expect(blockOf(reInspected, 'p10')['editable']).toBe(false);
  });
});

describe('Word images (W-06)', () => {
  const xmlOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/document.xml'));
  const relsOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('word/_rels/document.xml.rels'));
  const typesOf = (document: Uint8Array): string =>
    new TextDecoder().decode(new OoxmlPackage(document).part('[Content_Types].xml'));
  const blockOf = (result: { metadata: { blocks: Array<Record<string, unknown>> } }, id: string) =>
    result.metadata.blocks.find((block) => block['blockId'] === id)!;
  const pngBytes = (width = 2, height = 3): Uint8Array => {
    const png = new PNG({ width, height });
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const idx = (png.width * y + x) << 2;
        png.data[idx] = 0x80;
        png.data[idx + 1] = 0x80;
        png.data[idx + 2] = 0x80;
        png.data[idx + 3] = 0xff;
      }
    return PNG.sync.write(png);
  };
  const jpegBytes = (width = 100, height = 50): Uint8Array =>
    jpeg.encode({ data: Buffer.alloc(width * height * 4, 128), width, height }, 90).data;
  // Fixture text column: A4 width 11906 twips minus 2×1800 margins.
  const maxWidthEmu = (11906 - 3600) * 635;

  test('inserts a default-size PNG in its own paragraph with media, rel and content type', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const png = pngBytes(2, 3);
    const result = engine.apply(
      document,
      [{ type: 'insertImage', assetId: 'logo-1', afterBlockId: 'p10', name: 'Logo' }],
      undefined,
      new Map([['logo-1', png]])
    );
    // A fresh paragraph lands between p10 and the table; it carries the
    // picture, no plain text and is never plain-text editable.
    expect(result.metadata.blocks.map((block) => block['blockId'])).toEqual([
      'p10',
      'p12',
      'p11',
      't1'
    ]);
    const block = blockOf(result, 'p12');
    expect(block['type']).toBe('paragraph');
    expect(block['text']).toBe('');
    expect(block['editable']).toBe(false);
    expect(block['runs']).toBeUndefined();
    // Default sizing renders pixels at 96 dpi: 1 px = 9525 EMU.
    expect(block['images']).toEqual([
      { name: 'Logo', widthEmu: 2 * 9525, heightEmu: 3 * 9525, media: 'word/media/image1.png' }
    ]);
    // The media part holds the authorized bytes verbatim.
    const archive = new OoxmlPackage(result.document);
    expect(archive.has('word/media/image1.png')).toBe(true);
    expect(Buffer.from(archive.part('word/media/image1.png')).equals(Buffer.from(png))).toBe(true);
    // The rels part gained an image relationship; Content-Types learned png.
    const rels = relsOf(result.document);
    expect(rels).toContain('Id="rIdOfficeImage1"');
    expect(rels).toContain(
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"'
    );
    expect(rels).toContain('Target="media/image1.png"');
    expect(typesOf(result.document)).toContain(
      '<Default Extension="png" ContentType="image/png"/>'
    );
    // The drawing declares its namespaces inline; the root learned xmlns:r
    // exactly once and the blip points at the fresh relationship.
    const xml = xmlOf(result.document);
    expect(
      xml.match(
        /xmlns:r="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships"/g
      )
    ).toHaveLength(1);
    expect(xml).toContain(
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
    );
    expect(xml).toContain('<wp:extent cx="19050" cy="28575"/>');
    expect(xml).toContain('<wp:docPr id="1" name="Logo"/>');
    expect(xml).toContain('<a:blip r:embed="rIdOfficeImage1"/>');
    // A fresh engine resolves the same view from the saved package — the
    // image media map is rebuilt from that package's own parsed rels.
    const reInspected = new DocxFormatEngine().inspect(result.document);
    expect(blockOf(reInspected, 'p12')['images']).toEqual([
      { name: 'Logo', widthEmu: 2 * 9525, heightEmu: 3 * 9525, media: 'word/media/image1.png' }
    ]);
    expect(blockOf(reInspected, 'p12')['editable']).toBe(false);
  });

  test('sizes explicit points to the text column, keeps aspect and allocates distinct parts', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const shot = jpegBytes(100, 50);
    const logo = pngBytes(2, 3);
    const result = engine.apply(
      document,
      [
        {
          type: 'insertImage',
          assetId: 'shot-1',
          afterBlockId: 'p10',
          name: 'Shot',
          widthPt: 600,
          heightPt: 400
        },
        { type: 'insertImage', assetId: 'logo-1', name: 'Logo' }
      ],
      undefined,
      new Map([
        ['shot-1', shot],
        ['logo-1', logo]
      ])
    );
    // 600×400pt exceeds the text column: the width caps and the height keeps
    // its ratio; the 2×3px PNG keeps its default 96 dpi size.
    const cappedCy = Math.round((400 * 12_700 * maxWidthEmu) / (600 * 12_700));
    const jpegBlock = blockOf(result, 'p12');
    expect(jpegBlock['images']).toEqual([
      { name: 'Shot', widthEmu: maxWidthEmu, heightEmu: cappedCy, media: 'word/media/image1.jpeg' }
    ]);
    const pngBlock = blockOf(result, 'p13');
    // Media serials are extension-scoped, mirroring the pptx nextPart
    // reference: image1.jpeg and image1.png are distinct parts.
    expect(pngBlock['images']).toEqual([
      { name: 'Logo', widthEmu: 2 * 9525, heightEmu: 3 * 9525, media: 'word/media/image1.png' }
    ]);
    const xml = xmlOf(result.document);
    expect(xml).toContain(`<wp:extent cx="${maxWidthEmu}" cy="${cappedCy}"/>`);
    expect(xml).toContain('<wp:docPr id="1" name="Shot"/>');
    expect(xml).toContain('<wp:docPr id="2" name="Logo"/>');
    expect(xml).toContain('r:embed="rIdOfficeImage1"');
    expect(xml).toContain('r:embed="rIdOfficeImage2"');
    // Both extensions are declared and each part holds its own bytes.
    const types = typesOf(result.document);
    expect(types).toContain('<Default Extension="png" ContentType="image/png"/>');
    expect(types).toContain('<Default Extension="jpeg" ContentType="image/jpeg"/>');
    const archive = new OoxmlPackage(result.document);
    expect(Buffer.from(archive.part('word/media/image1.jpeg')).equals(Buffer.from(shot))).toBe(
      true
    );
    expect(Buffer.from(archive.part('word/media/image1.png')).equals(Buffer.from(logo))).toBe(true);
  });

  test('refuses missing anchors, unauthorized assets and undecodable bytes', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const command = { type: 'insertImage', assetId: 'logo-1', afterBlockId: 'p999' };
    expect(() =>
      engine.apply(document, [command], undefined, new Map([['logo-1', pngBytes()]]))
    ).toThrow(/p999 is missing/);
    // Without an assets map at all.
    expect(() => engine.apply(document, [{ type: 'insertImage', assetId: 'logo-1' }])).toThrow(
      /not authorized/
    );
    // And with an empty map — bytes must come from the authorization.
    expect(() =>
      engine.apply(document, [{ type: 'insertImage', assetId: 'logo-1' }], undefined, new Map())
    ).toThrow(/not authorized/);
    expect(() =>
      engine.apply(
        document,
        [{ type: 'insertImage', assetId: 'bad-1' }],
        undefined,
        new Map([['bad-1', bytes('not an image')]])
      )
    ).toThrow(/decodable PNG\/JPEG/);
  });

  test('rejects malformed insertImage commands', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const invalid: Array<[string, Record<string, unknown>]> = [
      ['unknown key', { type: 'insertImage', assetId: 'a', extra: 1 }],
      ['empty asset id', { type: 'insertImage', assetId: '' }],
      ['oversized asset id', { type: 'insertImage', assetId: 'a'.repeat(201) }],
      ['control in asset id', { type: 'insertImage', assetId: 'a\u0007b' }],
      ['bad anchor', { type: 'insertImage', assetId: 'a', afterBlockId: 'x1' }],
      ['empty name', { type: 'insertImage', assetId: 'a', name: '' }],
      ['quote in name', { type: 'insertImage', assetId: 'a', name: 'say "hi"' }],
      ['width alone', { type: 'insertImage', assetId: 'a', widthPt: 100 }],
      ['height alone', { type: 'insertImage', assetId: 'a', heightPt: 100 }],
      ['zero width', { type: 'insertImage', assetId: 'a', widthPt: 0, heightPt: 100 }],
      ['oversized width', { type: 'insertImage', assetId: 'a', widthPt: 2000, heightPt: 100 }],
      ['non-finite height', { type: 'insertImage', assetId: 'a', widthPt: 100, heightPt: 'big' }]
    ];
    for (const [name, command] of invalid)
      expect(
        () => engine.apply(document, [command], undefined, new Map([['a', pngBytes()]])),
        `case: ${name}`
      ).toThrow(/Word image insertion is invalid/);
  });

  test('deleting the image paragraph keeps the media part and relationship behind', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const inserted = engine.apply(
      document,
      [{ type: 'insertImage', assetId: 'logo-1', afterBlockId: 'p10', name: 'Logo' }],
      undefined,
      new Map([['logo-1', pngBytes()]])
    );
    const deleted = engine.apply(inserted.document, [{ type: 'deleteParagraph', blockId: 'p12' }]);
    expect(deleted.metadata.blocks.map((block) => block['blockId'])).toEqual(['p10', 'p11', 't1']);
    // The removal is a pure document.xml patch: media and rels stay behind,
    // matching Word's own behavior of dropping unused rels itself.
    const archive = new OoxmlPackage(deleted.document);
    expect(archive.has('word/media/image1.png')).toBe(true);
    expect(relsOf(deleted.document)).toContain('Id="rIdOfficeImage1"');
    expect(xmlOf(deleted.document)).not.toContain('<w:drawing');
  });

  test('inserts a link and an image in one transaction over one xmlns:r declaration', () => {
    const engine = new DocxFormatEngine();
    const document = documentFixture();
    const result = engine.apply(
      document,
      [
        {
          type: 'insertHyperlink',
          blockId: 'p10',
          start: 0,
          count: 2,
          url: 'https://example.com/'
        },
        { type: 'insertImage', assetId: 'logo-1', afterBlockId: 'p10', name: 'Logo' }
      ],
      undefined,
      new Map([['logo-1', pngBytes()]])
    );
    const xml = xmlOf(result.document);
    expect(
      xml.match(
        /xmlns:r="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships"/g
      )
    ).toHaveLength(1);
    expect(xml).toContain('r:id="rIdOfficeLink1"');
    expect(xml).toContain('r:embed="rIdOfficeImage1"');
    const rels = relsOf(result.document);
    expect(rels).toContain('Id="rIdOfficeLink1"');
    expect(rels).toContain('Id="rIdOfficeImage1"');
    expect(blockOf(result, 'p10')['links']).toEqual([
      { start: 0, count: 2, url: 'https://example.com/' }
    ]);
    expect(blockOf(result, 'p12')['images']).toHaveLength(1);
  });
});
