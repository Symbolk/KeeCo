import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { ArchivedPackages } from './ArchivedPackages';

vi.mock('@keeco/shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([
  ['upstream/', 'plugin.json', 'agent-plugins'],
  ['skills/demo/', 'SKILL.md', 'skill']
])(
  'restores only original %s bytes into an inert owner-scoped import',
  async (prefix, entry, format) => {
    const digest = 'sha256:' + 'a'.repeat(64);
    vi.mocked(apiGet).mockImplementation(async (path) =>
      path.endsWith('package-archive')
        ? [{ digest, created: '2026-06-01' }]
        : {
            files: [
              { path: 'app.yaml', base64: btoa('old installation wrapper') },
              { path: prefix + entry, base64: 'YWJj' },
              { path: prefix + 'images/test.png', base64: '/wAB' }
            ]
          }
    );
    vi.mocked(apiCommand).mockResolvedValue({ revision: { packageKey: 'demo' } });
    const imported = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ArchivedPackages owner="local-owner:alice" onImported={imported} />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('历史安装包'));
    fireEvent.click(screen.getByRole('button', { name: '导入为插件' }));
    await waitFor(() => expect(imported).toHaveBeenCalledWith('demo'));
    const scope = expect.objectContaining({ inheritTenantScope: false, query: { scope: 'own' } });
    expect(apiGet).toHaveBeenLastCalledWith(
      '/api/v1/standard-plugins/package-archive/' + encodeURIComponent(digest),
      scope
    );
    expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/standard-plugins/imports',
      {
        format,
        idempotencyKey: 'restore:' + digest,
        files: [
          { path: entry, contentBase64: 'YWJj' },
          { path: 'images/test.png', contentBase64: '/wAB' }
        ]
      },
      scope
    );
  }
);

it('keeps a custom package downloadable and never submits it for import', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.endsWith('package-archive')
      ? [{ digest: 'sha256:' + 'a'.repeat(64), created: '2026-06-01' }]
      : { files: [{ path: 'app.yaml', base64: 'YQ==' }] }
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ArchivedPackages owner="account:test" onImported={vi.fn()} />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('历史安装包'));
  fireEvent.click(screen.getByRole('button', { name: '导入为插件' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: '下载' })).toBeTruthy();
  expect(apiCommand).not.toHaveBeenCalled();
});

it('requests a switch to the original personal workspace before reading private package contents', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path.endsWith('package-archive'))
      return [{ digest: 'sha256:' + 'f'.repeat(64), created: '2026-06-01' }];
    if (path.endsWith('capabilities'))
      throw new ApiError(403, 'Forbidden', { error: { code: 'personal_plugin_catalog_required' } });
    throw new Error('unexpected private file read');
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ArchivedPackages owner="account:test" onImported={vi.fn()} />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('历史安装包'));
  fireEvent.click(screen.getByRole('button', { name: '导入为插件' }));
  expect((await screen.findByRole('alert')).textContent).toContain('切换');
  expect(apiGet).toHaveBeenCalledTimes(2);
  expect(apiCommand).not.toHaveBeenCalled();
});
