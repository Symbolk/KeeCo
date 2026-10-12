import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Button, CopyButton, IconButton, SaveButton } from './Controls';
import { copyTextToClipboard } from './copyText';

vi.mock('./copyText', () => ({ copyTextToClipboard: vi.fn() }));
it('defaults secondary actions to text and preserves theme primary actions', () => {
  render(
    <>
      <Button>返回</Button>
      <SaveButton />
      <SaveButton primary={false}>保存草稿</SaveButton>
      <IconButton label="复制链接" icon={<span />} />
    </>
  );
  expect(screen.getByRole('button', { name: '返回' }).classList.contains('ant-btn-text')).toBe(
    true
  );
  expect(screen.getByRole('button', { name: '保存' }).classList.contains('ant-btn-primary')).toBe(
    true
  );
  expect(screen.getByRole('button', { name: '保存草稿' }).classList.contains('ant-btn-text')).toBe(
    true
  );
  expect(screen.getByRole('button', { name: '复制链接' }).getAttribute('title')).toBe('复制链接');
});
it('reports copy success only after the clipboard succeeds', async () => {
  vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const onCopyError = vi.fn(),
    onCopied = vi.fn();
  render(<CopyButton value="copy me" onCopied={onCopied} onCopyError={onCopyError} />);
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  await waitFor(() => expect(onCopyError).toHaveBeenCalledOnce());
  expect(onCopied).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  await screen.findByRole('button', { name: '已复制' });
  expect(onCopied).toHaveBeenCalledOnce();
});
