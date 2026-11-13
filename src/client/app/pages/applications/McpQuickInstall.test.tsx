import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applicationsApi } from '@keeco/shared/api/applications';
import { applicationInstallationDetailFixture as detail } from '@keeco/shared/test/application-fixtures';
import { McpQuickInstall } from './McpQuickInstall';
vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: { createMcp: vi.fn(), inspectPackage: vi.fn(), installPackage: vi.fn() }
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('inspects before installation, retries the same intent, and refreshes the asset list', async () => {
  const source = { files: [{ path: 'app.yaml', base64: 'ZmFrZQ==' }] };
  vi.mocked(applicationsApi.createMcp).mockResolvedValue(source);
  vi.mocked(applicationsApi.inspectPackage).mockResolvedValue(detail.version.definition);
  vi.mocked(applicationsApi.installPackage)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(detail);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const installed = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <McpQuickInstall scope={['mcp-test']} onInstalled={installed} />
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByLabelText('服务名称'), { target: { value: 'Research' } });
  fireEvent.click(screen.getByRole('button', { name: '继续配置连接' }));
  await waitFor(() => expect(applicationsApi.installPackage).toHaveBeenCalledTimes(1));
  expect(installed).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '继续配置连接' }).hasAttribute('disabled')).toBe(
      false
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '继续配置连接' }));
  await waitFor(() => expect(installed).toHaveBeenCalledWith(detail));
  const calls = vi.mocked(applicationsApi.installPackage).mock.calls;
  expect(calls[0]![0].requestKey).toBe(calls[1]![0].requestKey);
  expect(applicationsApi.inspectPackage).toHaveBeenCalledWith(source);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['mcp-test'] });
});
