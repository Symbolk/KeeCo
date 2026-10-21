import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
import { StandardPluginImportModal } from './StandardPluginImportModal';

vi.mock('../../shared/api/client', () => ({ apiCommand: vi.fn(), apiGet: vi.fn() }));
beforeEach(() => {
  vi.mocked(apiGet).mockResolvedValue({ import: true, catalog: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function pluginFiles() {
  return ['plugin.json', 'mcp.json'].map((name) => {
    const file = new File([JSON.stringify({ name: 'my-plugin' })], name);
    Object.defineProperty(file, 'webkitRelativePath', { value: `my-plugin/${name}` });
    return file;
  });
}

it('imports immutable folder bytes, retaining the idempotency key when retrying a refused request', async () => {
  const imported = vi.fn();
  vi.mocked(apiCommand).mockRejectedValueOnce(new ApiError(403, 'unauthorized'));
  render(<StandardPluginImportModal onClose={() => {}} onImported={imported} />);
  await waitFor(() =>
    expect((screen.getByLabelText('插件目录') as HTMLInputElement).disabled).toBe(false)
  );
  fireEvent.change(screen.getByLabelText('插件目录'), { target: { files: pluginFiles() } });
  fireEvent.click(screen.getByRole('button', { name: '导入插件目录' }));
  await screen.findByText('无权管理该范围的插件；企业插件需要相应的企业授权。');
  const payload = vi.mocked(apiCommand).mock.calls[0]![1] as {
    idempotencyKey: string;
    files: { path: string; contentBase64: string }[];
  };
  expect(payload.files.map((file) => file.path)).toEqual(['plugin.json', 'mcp.json']);
  expect(JSON.parse(atob(payload.files[0]!.contentBase64))).toEqual({ name: 'my-plugin' });
  expect(imported).not.toHaveBeenCalled();
  vi.mocked(apiCommand).mockResolvedValueOnce({
    revision: { packageId: 'server-issued-package', packageKey: 'my-plugin' }
  });
  fireEvent.click(screen.getByRole('button', { name: '导入插件目录' }));
  await waitFor(() =>
    expect(imported).toHaveBeenCalledWith({
      packageId: 'server-issued-package',
      packageKey: 'my-plugin'
    })
  );
  expect(vi.mocked(apiCommand).mock.calls[1]![1]).toEqual(payload);
});

it('rejects an incomplete folder without sending an import', async () => {
  render(<StandardPluginImportModal onClose={() => {}} onImported={() => {}} />);
  await waitFor(() =>
    expect((screen.getByLabelText('插件目录') as HTMLInputElement).disabled).toBe(false)
  );
  fireEvent.change(screen.getByLabelText('插件目录'), {
    target: { files: [new File(['text'], 'README.md')] }
  });
  fireEvent.click(screen.getByRole('button', { name: '导入插件目录' }));
  await screen.findByText('请选择根目录包含 plugin.json 的完整插件目录。');
  expect(apiCommand).not.toHaveBeenCalled();
});

it('does not stage an import when the host lacks the catalog and installation surface', async () => {
  vi.mocked(apiGet).mockResolvedValue({ import: true, catalog: false });
  render(<StandardPluginImportModal onClose={() => {}} onImported={() => {}} />);
  await screen.findByText('此宿主尚未装配标准插件目录与安装界面。');
  expect((screen.getByLabelText('插件目录') as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '导入插件目录' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(apiCommand).not.toHaveBeenCalled();
});
