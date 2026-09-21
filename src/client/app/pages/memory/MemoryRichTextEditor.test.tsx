import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryRichTextEditor,
  markdownToMemoryEditorHTML,
  memoryEditorHTMLToMarkdown
} from './MemoryRichTextEditor';

describe('MemoryRichTextEditor', () => {
  afterEach(cleanup);

  it('converts common Markdown structures to editor HTML and back', () => {
    const markdown = ['## 小结', '', '- 项目 A', '- 项目 B', '', '正文 **重点**', ''].join('\n');
    const html = markdownToMemoryEditorHTML(markdown);

    expect(html).toContain('<h2>小结</h2>');
    expect(html).toContain('<strong>重点</strong>');
    expect(memoryEditorHTMLToMarkdown(html)).toBe(markdown);
  });

  it('edits and saves HTML after losing focus', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRichTextEditor
        value="<p>原始正文</p>"
        ariaLabel="记忆正文内容"
        toolbarAriaLabel="记忆正文格式工具栏"
        emptyActionLabel="点击开始编辑记忆正文"
        onSave={onSave}
        onSaveStateChange={vi.fn()}
      />
    );

    const editor = await screen.findByRole('textbox', { name: '记忆正文内容' });
    fireEvent.click(editor);
    expect(screen.getByRole('toolbar', { name: '记忆正文格式工具栏' })).toBeTruthy();

    fireEvent.focus(editor);
    editor.innerHTML = '<p>修改后的正文</p>';
    fireEvent.input(editor);
    fireEvent.blur(editor);

    await waitFor(() => expect(onSave).toHaveBeenCalledWith('<p>修改后的正文</p>'));
  });

  it('lets an empty document start editing from the empty action', async () => {
    render(
      <MemoryRichTextEditor
        value=""
        ariaLabel="记忆正文内容"
        toolbarAriaLabel="记忆正文格式工具栏"
        emptyActionLabel="点击开始编辑记忆正文"
        onSave={vi.fn()}
        onSaveStateChange={vi.fn()}
      />
    );

    const start = await screen.findByRole('button', { name: '点击开始编辑记忆正文' });
    fireEvent.click(start);
    expect(screen.getByRole('toolbar', { name: '记忆正文格式工具栏' })).toBeTruthy();
  });
});
