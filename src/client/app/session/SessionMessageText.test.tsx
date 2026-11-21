import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SessionMessageText from './SessionMessageText';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe('session answer formatting', () => {
  it('waits for a completed Mermaid fence and preserves access to its source', () => {
    const text = '```mermaid\nflowchart LR\nA-->B\n```';
    const view = render(<SessionMessageText text={text} streaming />);
    expect(view.container.querySelector('pre code')?.textContent).toContain('A-->B');
    expect(screen.queryByRole('button', { name: '查看源码' })).toBeNull();
    view.rerender(<SessionMessageText text={text} />);
    fireEvent.click(screen.getByRole('button', { name: '查看源码' }));
    expect(view.container.querySelector('pre code')?.textContent).toContain('A-->B');
    expect(screen.getByRole('button', { name: '查看图表' })).toBeTruthy();
  });

  it('groups adjacent photos in order, keeps prose boundaries, and downloads the viewed photo', async () => {
    const path =
      '/api/v1/agent-attachments/download?attachmentId=01900000-0000-7000-8000-00000000000';
    render(
      <SessionMessageText
        text={`![客流](${path}1)\n\n![座位](${path}2)\n\n以下是另一项统计。\n\n![借还](${path}3)`}
      />
    );
    const group = screen.getByRole('group', { name: '图片组' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual(['客流', '座位']);
    expect(screen.getByRole('button', { name: /查看原图.*借还/ })).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: '客流' }));
    const dialog = await screen.findByRole('dialog', { name: '客流' });
    fireEvent.keyDown(within(dialog).getByRole('button', { name: '下一张' }), {
      key: 'ArrowRight'
    });
    expect(screen.getByRole('dialog', { name: '座位' })).toBe(dialog);
    expect(within(dialog).getByRole('link', { name: '下载原图' }).getAttribute('href')).toBe(
      path + '2'
    );
    const stage = within(dialog).getByRole('img', { name: '座位' });
    fireEvent.touchStart(stage, { touches: [{ clientX: 10, clientY: 10 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 20, clientY: 110 }] });
    expect(screen.getByRole('dialog', { name: '座位' })).toBe(dialog);
    fireEvent.touchStart(stage, { touches: [{ clientX: 10, clientY: 10 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 110, clientY: 20 }] });
    expect(screen.getByRole('dialog', { name: '客流' })).toBe(dialog);
  });

  it('only opens a citation when both its label and URL match the source entry', () => {
    render(
      <SessionMessageText
        text={
          '[S1](https://example.org/source)\n\n另一篇 [S1](https://example.org/other)。\n\n- S1 · 2026-11-21 · 馆刊 · [开放时间](https://example.org/source)'
        }
      />
    );
    expect(screen.getByRole('button', { name: 'S1' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'S1' }).getAttribute('href')).toBe(
      'https://example.org/other'
    );
  });

  it('links the files delivered in this run to KeeCo when the answer invents a download host', () => {
    const id = '019f0000-0000-7000-8000-000000000004';
    const path = '/api/v1/agent-attachments/download?attachmentId=' + id;
    const elsewhere = 'https://example.com' + path.replace(/4$/, '5');
    render(
      <SessionMessageText
        deliveredFileIds={[id]}
        text={`[简报](https://internal-api.keeco.cn${path})\n\n[其他附件](${elsewhere}) 和 [原文](https://news.example/story)`}
      />
    );
    expect(screen.getByRole('link', { name: '简报' }).getAttribute('href')).toBe(path);
    expect(screen.getByRole('link', { name: '其他附件' }).getAttribute('href')).toBe(elsewhere);
    expect(screen.getByRole('link', { name: '原文' }).getAttribute('href')).toBe(
      'https://news.example/story'
    );
  });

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
