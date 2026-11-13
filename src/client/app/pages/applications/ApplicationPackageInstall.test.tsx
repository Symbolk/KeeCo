import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applicationsApi } from '@keeco/shared/api/applications';
import { applicationInstallationDetailFixture as detail } from '@keeco/shared/test/application-fixtures';
import { ApplicationPackageInstall } from './ApplicationPackageInstall';

vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: {
    inspectPackage: vi.fn(),
    installPackage: vi.fn(),
    importAgentPlugin: vi.fn()
  }
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('checks a local package before installation, preserves failed intent for retry, and opens its management record', async () => {
  vi.mocked(applicationsApi.inspectPackage).mockResolvedValue(detail.version.definition);
  vi.mocked(applicationsApi.installPackage)
    .mockRejectedValueOnce(new Error('Temporary failure'))
    .mockResolvedValueOnce(detail);
  const installed = vi.fn();
  const { container } = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <ApplicationPackageInstall scope={['test-install']} onInstalled={installed} />
    </QueryClientProvider>
  );
  expect(screen.queryByRole('button', { name: '安装到当前设备' })).toBeNull();
  const file = new File(['app'], 'app.yaml');
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new TextEncoder().encode('app').buffer
  });
  Object.defineProperty(file, 'webkitRelativePath', { value: 'example/app.yaml' });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByText('已选择 1 个文件');
  fireEvent.click(screen.getByRole('button', { name: '检查安装包' }));
  const button = await screen.findByRole('button', { name: '安装到当前设备' });
  expect(applicationsApi.installPackage).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(applicationsApi.installPackage).toHaveBeenCalledTimes(1));
  await screen.findByText('所选文件仍保留在页面中，可以重试。连接和访问权限不会自动授予。');
  fireEvent.click(screen.getByRole('button', { name: '安装到当前设备' }));
  await waitFor(() => expect(installed).toHaveBeenCalledWith(detail));
  const calls = vi.mocked(applicationsApi.installPackage).mock.calls;
  expect(calls[1]![0]).toEqual(calls[0]![0]);
  expect(calls[0]![0].package.files[0]!.path).toBe('app.yaml');
  expect(screen.queryByText('发布')).toBeNull();
});
