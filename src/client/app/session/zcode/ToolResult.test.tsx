import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ToolResult from './ToolResult';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ZCode tool results', () => {
  it('opens complete long document content in a separate dialog and copies its untouched tail', async () => {
    const text = '文档段落\n'.repeat(2000) + 'END-完整结尾';
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<ToolResult text={text} label="文档内容" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('region', { name: '文档内容' }).querySelector('.sess-result-preview pre')
        ?.textContent
    ).toBe(text);
    fireEvent.click(screen.getByRole('button', { name: '查看全文' }));
    expect(within(await screen.findByRole('dialog')).getByText(/END-完整结尾/).textContent).toBe(
      text
    );
    fireEvent.click(screen.getByRole('button', { name: '复制结果' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
  });
  it('keeps short text compact but provides controls for structured results', () => {
    const { rerender } = render(<ToolResult text="hello session" />);
    expect(screen.getByRole('region', { name: '结果' }).textContent).toBe('hello session');
    expect(screen.queryByRole('button', { name: '复制结果' })).toBeNull();
    rerender(<ToolResult text={'{"text":"hello session"}'} />);
    expect(screen.queryByRole('heading', { name: '结果' })).toBeNull();
    const wrap = screen.getByRole('button', { name: '切换结果换行' });
    expect(wrap.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(wrap);
    expect(wrap.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('region', { name: '结果' }).querySelector('pre')?.dataset.wrap).toBe(
      'false'
    );
  });

  it('copies the original output and reports clipboard rejection', async () => {
    const text = '{"value": false, "count": 0}';
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<ToolResult text={text} />);
    fireEvent.click(screen.getByRole('button', { name: '复制结果' }));
    await waitFor(() => expect(screen.getByText('已复制')).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(text);
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    fireEvent.click(screen.getByRole('button', { name: '复制结果' }));
    await waitFor(() => expect(screen.getByText('复制失败，请手动选择')).toBeTruthy());
  });

  it('renders tool-provided markup as inert text', () => {
    const text = '<img src=x onerror="alert(1)">';
    render(<ToolResult text={text} />);
    const result = screen.getByRole('region', { name: '结果' });
    expect(result.textContent).toBe(text);
    expect(result.querySelector('img')).toBeNull();
  });
});
