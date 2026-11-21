import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { AttachmentTextExtraction } from '@keeco/office';
import { OfficeExtractionCache } from '../../packages/plugins/src/modules/office/extraction-cache.js';

// Parser-result storage checks; no model or inference service is involved.
const extraction = (text: string): AttachmentTextExtraction => ({
  text,
  truncated: false,
  parserVersion: 'office-inspect-v2',
  contentDigest: `sha256:${createHash('sha256').update(text).digest('hex')}`,
  parseDigest: `sha256:${createHash('sha256').update(text).digest('hex')}`
});
const read = (cache: OfficeExtractionCache, value: AttachmentTextExtraction) =>
  cache.get('docx', value.contentDigest, value.parserVersion);

it('separates format, parser version and content while protecting cached values from caller mutation', () => {
  const cache = new OfficeExtractionCache();
  const value = extraction('原文');
  cache.remember('docx', value);
  value.text = 'caller changed';
  expect(read(cache, value)?.text).toBe('原文');
  const result = read(cache, value)!;
  result.text = 'another change';
  expect(read(cache, value)?.text).toBe('原文');
  expect(cache.get('pdf', value.contentDigest, value.parserVersion)).toBeUndefined();
  expect(cache.get('docx', value.contentDigest, 'next-parser')).toBeUndefined();
  expect(read(cache, extraction('新版'))).toBeUndefined();
  cache.clear();
  expect(read(cache, value)).toBeUndefined();
});

it('evicts least recently used results at the entry limit', () => {
  const cache = new OfficeExtractionCache({ entries: 2, bytes: 4096, entryBytes: 4096 });
  const [a, b, c] = ['一', '二', '三'].map(extraction) as [
    AttachmentTextExtraction,
    AttachmentTextExtraction,
    AttachmentTextExtraction
  ];
  cache.remember('docx', a);
  cache.remember('docx', b);
  expect(read(cache, a)).toEqual(a);
  cache.remember('docx', c);
  expect(read(cache, a)).toEqual(a);
  expect(read(cache, b)).toBeUndefined();
  expect(read(cache, c)).toEqual(c);
});

it('bounds total serialized bytes, replaces accounting and excludes oversized sheets even with short text', () => {
  const a = extraction('a'),
    b = extraction('b'),
    c = extraction('c');
  const bytes = Buffer.byteLength(JSON.stringify(a));
  const cache = new OfficeExtractionCache({ entries: 32, bytes: bytes * 2, entryBytes: bytes });
  cache.remember('docx', a);
  cache.remember('docx', a);
  cache.remember('docx', b);
  expect(read(cache, a)).toEqual(a);
  cache.remember('docx', c);
  expect(read(cache, b)).toBeUndefined();
  expect(read(cache, a)).toEqual(a);
  const sheet = {
    ...a,
    truncated: true,
    sheets: [
      {
        key: 'sheet',
        name: 'sheet',
        cells: [
          { cell: 'A1', value: 'x'.repeat(1000), type: 'string', formula: '', calculation: '' }
        ]
      }
    ]
  };
  cache.remember('xlsx', sheet);
  expect(cache.get('xlsx', sheet.contentDigest, sheet.parserVersion)).toBeUndefined();
  expect(read(cache, c)).toEqual(c);
});
