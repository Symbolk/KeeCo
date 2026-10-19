import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
const { resolve } = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('./bundled', () => ({
  createBundledOfficeUI: async () => ({ editors: { resolve }, dispose: async () => {} })
}));
import { OfficeWordSurface } from './surfaces';
const props = (documentId: string, version = 1) =>
  ({ session: { document: { documentId, version } } }) as ComponentProps<typeof OfficeWordSurface>;
beforeEach(() => resolve.mockReset());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('keeps the loaded editor and its local draft during an upgrade and binds the new release for the next document', async () => {
  const first = vi.fn(async () => ({
    default: () => <input aria-label="旧版本编辑器" defaultValue="" />
  }));
  const second = vi.fn(async () => ({
    default: () => <input aria-label="新版本编辑器" defaultValue="" />
  }));
  resolve.mockReturnValue({ load: first });
  const mounted = render(<OfficeWordSurface {...props('a')} />);
  fireEvent.change(await screen.findByRole('textbox', { name: '旧版本编辑器' }), {
    target: { value: '正在输入的草稿' }
  });
  resolve.mockReturnValue({ load: second });
  mounted.rerender(<OfficeWordSurface {...props('a', 2)} />);
  expect((screen.getByRole('textbox', { name: '旧版本编辑器' }) as HTMLInputElement).value).toBe(
    '正在输入的草稿'
  );
  expect(second).not.toHaveBeenCalled();
  mounted.rerender(<OfficeWordSurface {...props('b')} />);
  expect(await screen.findByRole('textbox', { name: '新版本编辑器' })).toBeTruthy();
  expect(second).toHaveBeenCalledOnce();
  expect(first).toHaveBeenCalledOnce();
});
it('contains a plugin load failure and retries without replacing the host session', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('chunk unavailable'))
    .mockResolvedValueOnce({
      default: ({ session }: ComponentProps<typeof OfficeWordSurface>) => (
        <div>文档 {session.document?.documentId}</div>
      )
    });
  resolve.mockReturnValue({ load });
  render(<OfficeWordSurface {...props('kept')} />);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('编辑器暂时无法加载')
  );
  fireEvent.click(screen.getByRole('button', { name: '重新加载编辑器' }));
  expect(await screen.findByText('文档 kept')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});
