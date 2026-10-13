import { describe, expect, it } from 'vitest';
import {
  removeComposerModeTags,
  removeComposerTags,
  composerAgentToken,
  composerCommandToken,
  composerModeToken,
  composerSkillToken,
  expandComposerTaggedPrompt,
  extractComposerTaggedPrompt,
  insertComposerToken,
  parseComposerTags
} from './composerTags';

describe('composer tags', () => {
  it('removes mechanism shortcuts while preserving text, line breaks and other controls', () => {
    expect(removeComposerModeTags('#专注接力 @资料员 /调研\n正文 #顺序执行')).toBe(
      ' @资料员 /调研\n正文 '
    );
    expect(removeComposerTags('#依赖并行 @资料员 /写作 正文', ['mode', 'agent'])).toBe(
      '  /写作 正文'
    );
  });
  it.each([
    ['#ReAct', 'adaptive'],
    ['#顺序执行', 'focused'],
    ['#依赖并行', 'parallel'],
    ['#智能协作', 'adaptive'],
    ['#专注接力', 'focused'],
    ['#快速并行', 'parallel']
  ])('resolves %s without changing the surrounding message', (token, mode) => {
    expect(expandComposerTaggedPrompt(`${token} 整理材料`)).toMatchObject({
      mode,
      modelMessage: '整理材料'
    });
    expect(parseComposerTags(token)[0].token).toBe(token);
  });
  it('inserts a token at the caret and replaces an active trigger', () => {
    expect(insertComposerToken('请看', 2, '@财务助手')).toEqual({
      value: '请看 @财务助手 ',
      caret: 9
    });
    expect(
      insertComposerToken('整理 +', 4, composerModeToken('focused'), { start: 3, end: 4 })
    ).toEqual({
      value: '整理 #顺序执行 ',
      caret: 9
    });
  });

  it('parses agent, skill, mode and command tags without eating surrounding text', () => {
    const parsed = parseComposerTags('@财务助手 /总结 #专注接力 这份周报 /压缩');
    expect(parsed.map((tag) => [tag.kind, tag.token])).toEqual([
      ['agent', '@财务助手'],
      ['skill', '/总结'],
      ['mode', '#专注接力'],
      ['command', '/压缩']
    ]);
    expect(extractComposerTaggedPrompt('@财务助手 /总结 #专注接力 这份周报').rest).toBe('这份周报');
  });

  it('expands skill prompts for the model while keeping compact commands distinct', () => {
    expect(expandComposerTaggedPrompt('@财务助手 /总结 #专注接力 这份周报')).toMatchObject({
      modelMessage: '请总结以下内容，并列出关键结论和待办：\n这份周报',
      mode: 'focused',
      agentNames: ['财务助手'],
      compact: false
    });
    expect(expandComposerTaggedPrompt('/压缩')).toMatchObject({
      compact: true,
      rest: '',
      modelMessage: ''
    });
    expect(composerSkillToken('总结')).toBe('/总结');
    expect(composerAgentToken('报告智能体')).toBe('@报告智能体');
    expect(composerCommandToken('compact-context')).toBe('/压缩');
  });
});
