import { describe, expect, it } from 'vitest';
import { parseSkillCatalog } from './skillCatalog';

describe('skill catalog reference data', () => {
  it('rejects malformed data and metadata for a different skill', () => {
    expect(parseSkillCatalog('not JSON', 'oss.skillhub.author.word')).toBeNull();
    expect(
      parseSkillCatalog({ key: 'skillhub.author.other' }, 'oss.skillhub.author.word')
    ).toBeNull();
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
});
