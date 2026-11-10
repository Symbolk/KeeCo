import { describe, expect, it } from 'vitest';
import { parseSkillCatalog } from './skillCatalog';

describe('skill catalog reference data', () => {
  it('rejects malformed data and metadata for a different skill', () => {
    expect(parseSkillCatalog('not JSON', 'oss.skillhub.author.word')).toBeNull();
    expect(
      parseSkillCatalog({ key: 'skillhub.author.other' }, 'oss.skillhub.author.word')
    ).toBeNull();
    // A hub-shaped key requires the real asset-id form; anything else must
    // keep matching explicitly, not by prefix alone.
    expect(
      parseSkillCatalog({ key: 'skillhub.author.other' }, 'linkee.community.not-a-hub-id')
    ).toBeNull();
    expect(parseSkillCatalog({ key: 'skillhub.author.word' }, undefined)).toBeNull();
  });

  it('omits unsafe links and malformed examples while retaining valid content', () => {
    const metadata = parseSkillCatalog(
      {
        key: 'skillhub.author.word',
        sourceUrl: 'javascript:alert(1)',
        tags: ['文档', 4],
        setup: ['上传资料', null],
        examples: [null, { title: '未完成' }, { title: '整理', prompt: '核对格式', output: '文档' }]
      },
      'oss.skillhub.author.word'
    );
    expect(metadata?.sourceUrl).toBeUndefined();
    expect(metadata?.tags).toEqual(['文档']);
    expect(metadata?.setup).toEqual(['上传资料']);
    expect(metadata?.examples).toHaveLength(1);
  });

  it('binds hub-installed skills structurally and keeps the upstream key as-is', () => {
    const metadata = parseSkillCatalog(
      { key: 'skillhub.author.word', author: '远端作者' },
      'linkee.community.0196e5f0-1234-7abc-8def-0123456789ab'
    );
    // The local identity is linkee.<source>.<assetId>; the catalog's key is
    // the upstream's own and is never rewritten to look local.
    expect(metadata?.key).toBe('skillhub.author.word');
    expect(metadata?.author).toBe('远端作者');
  });

  it('accepts tenant-native catalogs whose key equals the skill key', () => {
    const metadata = parseSkillCatalog({ key: 'contract.review' }, 'contract.review');
    expect(metadata?.key).toBe('contract.review');
  });
});
