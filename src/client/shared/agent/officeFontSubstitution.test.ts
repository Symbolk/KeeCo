import { describe, expect, it } from 'vitest';
import type { DocxBlock } from '../api/office';
import { fontSubstitutionCommands } from './officeFontSubstitution';

const paragraph = (overrides: Partial<DocxBlock>): DocxBlock =>
  ({ blockId: 'p1', type: 'paragraph', text: '', ...overrides }) as DocxBlock;

describe('fontSubstitutionCommands', () => {
  it('maps each substituted run to a scalar setRunStyle range with grapheme-safe offsets', () => {
    const commands = fontSubstitutionCommands(
      [
        paragraph({
          blockId: 'p5',
          runs: [
            { text: '前🇨🇳后甲', format: { fontEa: '缺字体' } },
            { text: '正常', format: { fontEa: '黑体' } },
            { text: '乙丙', format: { fontEa: '缺字体' } }
          ]
        })
      ],
      [{ from: '缺字体', to: '楷体' }]
    );
    // 前🇨🇳后甲 is four graphemes; the later run starts at 4 + 2 = 6.
    expect(commands).toEqual([
      { type: 'setRunStyle', blockId: 'p5', start: 0, count: 4, fontEa: '楷体' },
      { type: 'setRunStyle', blockId: 'p5', start: 6, count: 2, fontEa: '楷体' }
    ]);
  });

  it('falls back to a whole-block command when only the block format carries the family', () => {
    const commands = fontSubstitutionCommands(
      [paragraph({ blockId: 'p2', format: { fontEa: '缺字体' } })],
      [{ from: '缺字体', to: '仿宋' }]
    );
    expect(commands).toEqual([{ type: 'setRunStyle', blockId: 'p2', fontEa: '仿宋' }]);
  });

  it('does not duplicate a block-level command when a run already matched', () => {
    const commands = fontSubstitutionCommands(
      [
        paragraph({
          blockId: 'p3',
          format: { fontEa: '缺字体' },
          runs: [{ text: '命中', format: { fontEa: '缺字体' } }]
        })
      ],
      [{ from: '缺字体', to: '黑体' }]
    );
    expect(commands).toEqual([
      { type: 'setRunStyle', blockId: 'p3', start: 0, count: 2, fontEa: '黑体' }
    ]);
  });

  it('skips protected, truncated, non-paragraph blocks and families without a choice', () => {
    const blocks: DocxBlock[] = [
      paragraph({ blockId: 'p1', editable: false, format: { fontEa: '缺字体' } }),
      paragraph({ blockId: 'p2', truncated: true, format: { fontEa: '缺字体' } }),
      { blockId: 't1', type: 'table', rows: 1, columns: 1 } as DocxBlock,
      paragraph({ blockId: 'p4', format: { fontEa: '未选字体' } })
    ];
    expect(fontSubstitutionCommands(blocks, [{ from: '缺字体', to: '' }])).toEqual([]);
    expect(fontSubstitutionCommands(undefined, [{ from: '缺字体', to: '黑体' }])).toEqual([]);
    expect(fontSubstitutionCommands(blocks, [])).toEqual([]);
  });
});
