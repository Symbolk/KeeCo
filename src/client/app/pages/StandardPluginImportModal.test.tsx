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
  await screen.findByText('请选择包含 plugin.json、package.json 或 SKILL.md 的目录。');
  expect(apiCommand).not.toHaveBeenCalled();
});

it('does not stage an import when the host has no import capability', async () => {
  vi.mocked(apiGet).mockResolvedValue({ import: false, catalog: true });
  render(<StandardPluginImportModal onClose={() => {}} onImported={() => {}} />);
  await waitFor(() => expect(apiGet).toHaveBeenCalled());
  expect((screen.getByLabelText('插件目录') as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '导入插件目录' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(apiCommand).not.toHaveBeenCalled();
});

it('imports a standalone SKILL.md through the plugin package endpoint', async () => {
  const imported = vi.fn();
  vi.mocked(apiCommand).mockResolvedValue({
    revision: { packageId: 'skill', packageKey: 'notes' }
  });
  render(<StandardPluginImportModal onClose={() => {}} onImported={imported} />);
  const input = screen.getByLabelText('技能文件') as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.change(input, {
    target: { files: [new File(['---\nname: notes\ndescription: Notes\n---\nNotes'], 'SKILL.md')] }
  });
  fireEvent.click(screen.getByRole('button', { name: '导入插件目录' }));
  await waitFor(() => expect(imported).toHaveBeenCalled());
  expect(apiCommand).toHaveBeenCalledWith(
    '/api/v1/standard-plugins/imports',
    expect.objectContaining({
      format: 'skill',
      files: [expect.objectContaining({ path: 'SKILL.md' })]
    }),
    expect.anything()
  );
});

it('imports a skill directory with its own package.json as skill assets', async () => {
  const imported = vi.fn();
  vi.mocked(apiCommand).mockResolvedValue({ revision: { packageId: 'one', packageKey: 'notes' } });
  render(<StandardPluginImportModal skillOnly onClose={() => {}} onImported={imported} />);
  const input = screen.getByLabelText('技能目录') as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.change(input, { target: { files: [new File(['{}'], 'package.json')] } });
  fireEvent.click(screen.getByRole('button', { name: '导入技能' }));
  await screen.findByText('请选择 SKILL.md 文件或包含它的技能目录。');
  expect(apiCommand).not.toHaveBeenCalled();
  fireEvent.change(input, {
    target: { files: [new File(['notes'], 'SKILL.md'), new File(['{}'], 'package.json')] }
  });
  fireEvent.click(screen.getByRole('button', { name: '导入技能' }));
  await waitFor(() => expect(imported).toHaveBeenCalled());
  expect(apiCommand).toHaveBeenCalledWith(
    '/api/v1/standard-plugins/imports',
    expect.objectContaining({
      format: 'skill',
      files: [
        expect.objectContaining({ path: 'SKILL.md' }),
        expect.objectContaining({ path: 'package.json' })
      ]
    }),
    expect.anything()
  );
});

it('requires explicit confirmation against the current digest before importing a new skill version', async () => {
  const imported = vi.fn();
  const digest = 'sha256:' + '1'.repeat(64);
  vi.mocked(apiCommand)
    .mockRejectedValueOnce(
      new ApiError(409, 'Conflict', {
        error: { code: 'skill_version_exists', expectedHeadDigest: digest }
      })
    )
    .mockResolvedValueOnce({ revision: { packageId: 'second', packageKey: 'notes' } });
  render(<StandardPluginImportModal onClose={() => {}} onImported={imported} />);
  const input = screen.getByLabelText('技能文件') as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.change(input, { target: { files: [new File(['new instruction'], 'SKILL.md')] } });
  fireEvent.click(screen.getByRole('button', { name: '导入插件目录' }));
  const update = await screen.findByRole('button', { name: '导入新版本' });
  expect(apiCommand).toHaveBeenCalledTimes(1);
  fireEvent.click(update);
  await waitFor(() => expect(imported).toHaveBeenCalled());
  expect(vi.mocked(apiCommand).mock.calls[1]![1]).toMatchObject({
    format: 'skill',
    expectedHeadDigest: digest
  });
});
