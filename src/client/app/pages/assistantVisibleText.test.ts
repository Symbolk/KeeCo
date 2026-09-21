import { describe, expect, it } from 'vitest';
import { assistantVisibleText } from './assistantVisibleText';

describe('assistant display projection', () => {
  it('keeps provider reasoning out of the visible reply throughout streaming', () => {
    const text = '<think>先检查原文档，再修改验收表格。</think>我会保留其他页面，更新这三页。';
    for (let end = 1; end < text.indexOf('我会'); end++) {
      expect(assistantVisibleText(text.slice(0, end), true)).toBe('');
    }
    expect(assistantVisibleText(text)).toBe('我会保留其他页面，更新这三页。');
    expect(text).toContain('先检查原文档');
  });
  it('handles multiple leading blocks and interrupted reasoning without exposing it', () => {
    expect(assistantVisibleText(' \n<think>阶段一</think>\n<THINK>阶段二</THINK>完成。')).toBe(
      '完成。'
    );
    expect(assistantVisibleText('<think>未结束的推理')).toBe('');
  });
  it('preserves ordinary replies, HTML examples and fenced code verbatim', () => {
    for (const text of [
      '你好！今天有什么安排？',
      '示例：<think>内容</think>',
      '```html\n<think>标签示例</think>\n```',
      '<article>内容</article>'
    ]) {
      expect(assistantVisibleText(text, true)).toBe(text);
    }
  });
});
