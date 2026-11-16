import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SessionMessageText from './SessionMessageText';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe('session answer formatting', () => {
  it('keeps model-authored line breaks inside table cells without enabling arbitrary HTML', () => {
    const { container } = render(
      <SessionMessageText
        text={
          '| 核对结果 |\n|---|\n| 标题正确<br>正文正确<BR />保存成功 |\n\n`<br>`\n\n<br onclick="alert(1)">\n\n<script>alert(1)</script>'
        }
      />
    );
    const cell = screen.getByRole('cell');
    expect(cell.querySelectorAll('br')).toHaveLength(2);
    expect(cell.textContent).toBe('标题正确\n正文正确\n保存成功');
    expect(container.querySelector('code')?.textContent).toBe('<br>');
    expect(container.querySelector('[onclick], script')).toBeNull();
    expect(container.querySelectorAll('br')).toHaveLength(2);
  });

  it('recovers escaped list boundaries in a final summary without rewriting literal escapes in items', () => {
    const text = String.raw`大纲：\n\n1. 封面\n2. 文件 C:\notes\n\n完成。`;
    const view = render(<SessionMessageText text={text} finalAnswer />);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '封面',
      String.raw`文件 C:\notes`
    ]);
    view.rerender(<SessionMessageText text={text} />);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('copies exact fenced code and displays a scrollable table', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { container } = render(
      <SessionMessageText
        text={'| A | B |\n|---|---|\n| 1 | 2 |\n\n```python\nprint("hello")\n```'}
      />
    );
    expect(screen.getByRole('table').parentElement?.className).toBe('sess-markdown-table');
    expect(screen.getByText('python')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '复制代码' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('print("hello")\n'));
    expect(screen.getByText('已复制')).toBeTruthy();
    expect(container.querySelector('pre code')?.textContent).toBe('print("hello")\n');
  });
  it('shows a clipboard failure without claiming success and leaves HTML inert', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
    });
    const { container } = render(
      <SessionMessageText
        text={'<script>alert(1)</script>\n\n```html\n<button>literal</button>\n```'}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '复制代码' }));
    await screen.findByText('复制失败，请手动选择');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre button')).toBeNull();
  });
});
