import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ToolResult from './ToolResult';
afterEach(cleanup);
describe('inline tool results', () => {
  it('expands the full document in place without a dialog or JSON card', () => {
    const text = '正文\n'.repeat(1000) + 'END-完整结尾';
    render(<ToolResult text={text} label="文档内容" />);
    expect(screen.queryByText(/END-完整结尾/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开全文' }));
    expect(screen.getByText(/END-完整结尾/).textContent).toBe(text);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('pre')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '收起内容' }));
    expect(screen.queryByText(/END-完整结尾/)).toBeNull();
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
    expect(screen.getByText('false')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });
});
