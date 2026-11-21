import { describe, expect, test } from 'vitest';
import { PNG } from 'pngjs';
import { DocxFormatEngine } from '../../packages/plugins/src/modules/office/service/src/docx-format.js';
import { OoxmlPackage } from '../../packages/plugins/src/modules/office/service/src/ooxml-package.js';
import { WordImageReader } from '../../packages/plugins/src/modules/office/service/src/docx-images.js';
import { scopeAuthorizeCommand } from '../../packages/plugins/src/modules/office/service/src/review-scope.js';
import { ComputeHost } from '../../packages/plugins/src/modules/office/service/src/worker-host.js';

const engine = new DocxFormatEngine();
const encode = (value: string) => new TextEncoder().encode(value);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
function source() {
  const created = engine.create('图片编辑', 'blank').document;
  return engine.apply(created, [
    { type: 'insertParagraph', text: '图前😀图后说明' },
    { type: 'setRunStyle', blockId: 'p2', bold: true }
  ]).document;
}
function png(color = 255) {
  const image = new PNG({ width: 12, height: 8 });
  image.data.fill(color);
  return PNG.sync.write(image);
}
const assets = new Map([
  ['book', png()],
  ['green', png(120)]
]);
const insert = {
  type: 'insertImage',
  blockId: 'p2',
  segmentIndex: 0,
  start: 3,
  assetId: 'book',
  widthPt: 90,
  alt: '书本 "示意" & <图>'
};
const picture = (content: Uint8Array, index = 0) =>
  (
    engine.inspect(content).metadata['blocks'] as {
      blockId: string;
      textSegments?: string[];
      images?: {
        imageId: string;
        imageIndex: number;
        editable: boolean;
        widthPt: number;
        heightPt: number;
        alt: string;
      }[];
    }[]
  ).find((block) => block.blockId === 'p2')!.images![index]!;

describe('native Word picture editing', () => {
  test('inserts between Unicode characters and keeps original text and run properties', () => {
    const original = source(),
      result = engine.apply(original, [insert], assets);
    const image = picture(result.document);
    expect(image).toMatchObject({
      editable: true,
      imageIndex: 0,
      widthPt: 90,
      heightPt: 60,
      alt: insert.alt
    });
    expect(
      (
        result.metadata['blocks'] as {
          blockId: string;
          text: string;
          textSegments?: string[];
          runs?: { format: { bold?: boolean } }[];
        }[]
      ).find((block) => block.blockId === 'p2')
    ).toMatchObject({
      text: '图前😀图后说明',
      textSegments: ['图前😀', '图后说明'],
      runs: [{ format: { bold: true } }, { format: { bold: true } }]
    });
    const archive = new OoxmlPackage(result.document);
    expect(new WordImageReader(archive).render(image.imageId).imageBytes).toEqual(
      new Uint8Array(assets.get('book')!)
    );
    for (const name of new OoxmlPackage(original)
      .names()
      .filter(
        (name) =>
          !['word/document.xml', 'word/_rels/document.xml.rels', '[Content_Types].xml'].includes(
            name
          )
      ))
      expect(archive.part(name)).toEqual(new OoxmlPackage(original).part(name));
  });
  test('copies on replacement and never changes another occurrence sharing the same resource', () => {
    const two = engine.apply(
      source(),
      [insert, { ...insert, segmentIndex: 1, start: 4, alt: '第二幅' }],
      assets
    ).document;
    const archive = new OoxmlPackage(two),
      first = picture(two),
      second = picture(two, 1);
    const shared = archive.replace(
      'word/document.xml',
      encode(
        decode(archive.part('word/document.xml')).replace(
          `r:embed="${second.imageId}"`,
          `r:embed="${first.imageId}"`
        )
      )
    );
    expect(() =>
      engine.apply(
        shared,
        [{ type: 'replaceImage', blockId: 'p2', imageId: first.imageId, assetId: 'green' }],
        assets
      )
    ).toThrow(/ambiguous/);
    const result = engine.apply(
      shared,
      [
        {
          type: 'replaceImage',
          blockId: 'p2',
          imageId: first.imageId,
          imageIndex: 0,
          assetId: 'green'
        }
      ],
      assets
    ).document;
    const reader = new WordImageReader(new OoxmlPackage(result));
    expect(reader.render(picture(result).imageId).imageBytes).toEqual(
      new Uint8Array(assets.get('green')!)
    );
    expect(reader.render(picture(result, 1).imageId).imageBytes).toEqual(
      new Uint8Array(assets.get('book')!)
    );
    expect(picture(result)).toMatchObject({ widthPt: 90, heightPt: 60 });
    for (const name of archive
      .names()
      .filter(
        (name) =>
          name !== 'word/document.xml' &&
          name !== 'word/_rels/document.xml.rels' &&
          name !== '[Content_Types].xml'
      ))
      expect(new OoxmlPackage(result).part(name)).toEqual(archive.part(name));
  });
  test('resizes both native extents, keeps aspect ratio, updates alt and deletes only the picture', () => {
    const original = engine.apply(source(), [insert], assets).document,
      image = picture(original);
    const resized = engine.apply(original, [
      {
        type: 'setImageProperties',
        blockId: 'p2',
        imageId: image.imageId,
        widthPt: 144,
        alt: '新说明'
      }
    ]).document;
    expect(picture(resized)).toMatchObject({ widthPt: 144, heightPt: 96, alt: '新说明' });
    expect(
      decode(new OoxmlPackage(resized).part('word/document.xml')).match(
        /cx="1828800" cy="1219200"/g
      )
    ).toHaveLength(2);
    const removed = engine.apply(resized, [
      { type: 'deleteImage', blockId: 'p2', imageId: image.imageId }
    ]);
    expect(
      (removed.metadata['blocks'] as { blockId: string; text: string; images?: unknown[] }[]).find(
        (block) => block.blockId === 'p2'
      )
    ).toMatchObject({ text: '图前😀图后说明' });
    expect(new OoxmlPackage(removed.document).part('word/media/officeImage1.png')).toEqual(
      new Uint8Array(assets.get('book')!)
    );
  });
  test('inserts on both empty sides and between two pictures inside a shared native run', () => {
    const original = engine.apply(source(), [insert], assets).document;
    const archive = new OoxmlPackage(original),
      xml = decode(archive.part('word/document.xml'));
    const drawing = xml.match(/<w:drawing\b[\s\S]*?<\/w:drawing>/)![0];
    const compact = xml.replace(
      /<w:p\b[^>]*w14:paraId="00000002"[^>]*>[\s\S]*?<\/w:p>/,
      `<w:p w14:paraId="00000002"><w:r><w:rPr><w:b/></w:rPr>${drawing}</w:r></w:p>`
    );
    expect(compact).not.toEqual(xml);
    const only = archive.replace('word/document.xml', encode(compact));
    const result = engine.apply(
      only,
      [
        { ...insert, segmentIndex: 0, start: 0, alt: '前' },
        { ...insert, segmentIndex: 2, start: 0, alt: '后' }
      ],
      assets
    );
    const block = (
      result.metadata['blocks'] as {
        blockId: string;
        textSegments?: string[];
        images?: unknown[];
      }[]
    ).find((block) => block.blockId === 'p2')!;
    expect(block.textSegments).toEqual(['', '', '', '']);
    expect(block.images).toHaveLength(3);
  });
  test('rejects malformed targets, invalid assets, grapheme splits and outside-paragraph edits', () => {
    const original = source();
    expect(() => engine.apply(original, [{ ...insert, assetId: 'missing' }], assets)).toThrow(
      /authorized/
    );
    expect(() =>
      engine.apply(original, [{ ...insert, arbitraryPath: '../../secret' }], assets)
    ).toThrow(/requires/);
    const combined = engine.apply(original, [
      { type: 'setTextBody', blockId: 'p2', text: 'a\u0301b' }
    ]).document;
    expect(() => engine.apply(combined, [{ ...insert, start: 1 }], assets)).toThrow(/grapheme/);
    const scope = { documentId: 'doc', version: 1, digest: 'd', format: 'docx', blockId: 'p2' };
    for (const type of ['insertImage', 'replaceImage', 'setImageProperties', 'deleteImage']) {
      expect(scopeAuthorizeCommand(scope, 'transact', { type, blockId: 'p2' })).toBe(true);
      expect(scopeAuthorizeCommand(scope, 'transact', { type, blockId: 'p3' })).toBe(false);
    }
    const withImage = engine.apply(original, [insert], assets).document;
    expect(() =>
      engine.apply(withImage, [
        {
          type: 'setImageProperties',
          blockId: 'p2',
          imageId: picture(withImage).imageId,
          widthPt: 0
        }
      ])
    ).toThrow();
  });
  test('passes authorized image bytes through the real bounded Word worker', async () => {
    const host = new ComputeHost({ maxWorkers: 1 });
    try {
      const result = await host.run<{ document: Uint8Array }>({
        operation: 'apply',
        format: 'docx',
        content: source(),
        commands: JSON.stringify([insert]),
        assets: Object.fromEntries(assets)
      });
      expect(picture(result.document!)).toMatchObject({ widthPt: 90, editable: true });
    } finally {
      await host.dispose();
    }
  });
});
