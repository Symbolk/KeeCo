import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ToolResult from './ToolResult';
afterEach(cleanup);
describe('inline tool results', () => {
  it('retains the entire result for scrolling without extra controls', () => {
    const text = '正文\n'.repeat(1000) + 'END-完整结尾';
    render(<ToolResult text={text} label="文档内容" />);
    expect(screen.getByText(/END-完整结尾/).textContent).toBe(text);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('renders search sources as links and snippets as ordinary lines', () => {
    render(
      <ToolResult
        text={JSON.stringify({
          results: [{ title: '论文', url: 'https://arxiv.org/abs/2303.11366', snippet: '检索摘要' }]
        })}
      />
    );
    expect(screen.getByRole('link', { name: '论文' }).getAttribute('href')).toBe(
      'https://arxiv.org/abs/2303.11366'
    );
    expect(screen.getByText('检索摘要')).toBeTruthy();
    expect(document.querySelector('pre')).toBeNull();
  });
  it('preserves false and zero values and renders untrusted markup and unsafe URLs as text', () => {
    render(
      <ToolResult
        text={JSON.stringify({
          value: false,
          count: 0,
          text: '<img src=x onerror="alert(1)">',
          url: 'javascript:alert(1)'
        })}
      />
    );
    expect(screen.getByLabelText('结果').textContent).toContain('false');
    expect(screen.getByLabelText('结果').textContent).toContain('0');
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });
});
