import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { RepositoryBrowserDialog } from './RepositoryBrowserDialog';
import { ConnectServiceForm } from './ConnectServiceForm';
import { apiGet, apiCommand } from '@keeco/shared/api';
import { MemoryRouter } from 'react-router-dom';
vi.mock('@keeco/shared/api', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
const connection = {
  kind: 'service',
  connectorId: 'github',
  connectionId: '019a15af-3605-7400-91ec-ffc8191cc668',
  ownerAccountId: '019a15af-3605-7401-91ec-ffc8191cc668',
  visibility: 'personal',
  status: 'active',
  accountLabel: 'GitHub · owner',
  grantedOperations: ['repositories', 'repository', 'branches'],
  connectedAt: '2026-10-21T00:00:00Z',
  expiresAt: null
};
const repo = {
  provider: 'github',
  externalId: '12',
  name: 'app',
  owner: 'owner',
  fullName: 'owner/app',
  description: '代码说明',
  private: true,
  archived: false,
  defaultBranch: 'main',
  webUrl: 'https://github.com/owner/app',
  cloneUrl: 'https://github.com/owner/app.git',
  updatedAt: null
};
function show(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
        })
      }
    >
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('browses real account-scoped repository and branch responses with explicit pagination', async () => {
  vi.mocked(apiGet).mockImplementation(async (path, options) => {
    if (path === '/api/v1/connections') return { connections: [connection] };
    if (path === '/api/v1/repositories')
      return {
        repositories:
          Number(options?.query?.page) === 2
            ? [{ ...repo, externalId: '13', name: 'other', fullName: 'owner/other' }]
            : [repo],
        page: Number(options?.query?.page),
        hasMore: Number(options?.query?.page) === 1
      };
    if (path === '/api/v1/repositories/branches')
      return {
        branches: [{ name: 'feature/task', commit: 'a'.repeat(40), protected: true }],
        page: 1,
        hasMore: false
      };
    throw Error('unexpected request');
  });
  show(<RepositoryBrowserDialog open onClose={vi.fn()} />);
  await screen.findByText('owner/app');
  fireEvent.click(screen.getByRole('button', { name: '加载更多仓库' }));
  await screen.findByText('owner/other');
  expect(screen.getByText('owner/app')).toBeTruthy();
  fireEvent.click(screen.getByText('owner/app'));
  await screen.findByText('feature/task');
  expect(screen.getByRole('link', { name: '在 GitHub 打开仓库' }).getAttribute('href')).toBe(
    repo.webUrl
  );
  const branchCall = vi
    .mocked(apiGet)
    .mock.calls.find(([path]) => path === '/api/v1/repositories/branches');
  expect(branchCall?.[1]?.query).toMatchObject({
    connectionId: connection.connectionId,
    provider: 'github',
    owner: 'owner',
    repo: 'app'
  });
});
it('does not render an access failure as an empty repository list', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path === '/api/v1/connections') return { connections: [connection] };
    throw new Error('访问令牌没有权限');
  });
  show(<RepositoryBrowserDialog open onClose={vi.fn()} />);
  await screen.findByText('访问令牌没有权限');
  expect(screen.queryByText('此账号当前没有可读取的仓库。')).toBeNull();
  expect(screen.getByRole('button', { name: '更新令牌' })).toBeTruthy();
});
it('connects a repository account with read operations and clears the token on success', async () => {
  vi.mocked(apiGet).mockResolvedValue({ connectors: [{ connectorId: 'github', title: 'GitHub' }] });
  vi.mocked(apiCommand).mockResolvedValue({ connection });
  const completed = vi.fn();
  show(<ConnectServiceForm initialProvider="github" onConnected={completed} />);
  fireEvent.change(screen.getByLabelText('访问令牌'), { target: { value: 'test-access-token' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并连接' }));
  await waitFor(() => expect(completed).toHaveBeenCalled());
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/connections', {
    connectorId: 'github',
    visibility: 'personal',
    account: {
      accessToken: 'test-access-token',
      operations: ['repositories', 'repository', 'branches']
    }
  });
  expect((screen.getByLabelText('访问令牌') as HTMLInputElement).value).toBe('');
  expect(screen.queryByLabelText('服务地址')).toBeNull();
});
it('updates the existing connection rather than creating another account or expanding its grants', async () => {
  vi.mocked(apiGet).mockResolvedValue({ connectors: [{ connectorId: 'github', title: 'GitHub' }] });
  vi.mocked(apiCommand).mockResolvedValue({ connection });
  show(
    <ConnectServiceForm
      connection={{
        connectionId: connection.connectionId,
        provider: 'github',
        accountLabel: connection.accountLabel
      }}
      onConnected={vi.fn()}
    />
  );
  fireEvent.change(screen.getByLabelText('访问令牌'), { target: { value: 'replacement-token' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并更新令牌' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      `/api/v1/connections/${connection.connectionId}/credential`,
      { accessToken: 'replacement-token' }
    )
  );
});

const linkedProjectId = '019a15af-3605-7402-91ec-ffc8191cc668';
const target = {
  provider: 'github',
  connectionId: connection.connectionId,
  externalId: repo.externalId,
  owner: repo.owner,
  repo: repo.name,
  branch: 'release/中文'
};
function repositoryLinkApi(
  options: { identity?: string; linked?: boolean; active?: boolean; transport?: boolean } = {}
) {
  let project = {
    id: linkedProjectId,
    revision: 4,
    repository: options.linked === false ? undefined : target
  };
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path === `/api/v1/projects/${linkedProjectId}`) return { project };
    if (path === '/api/v1/connections')
      return { connections: options.active === false ? [] : [connection] };
    if (path === '/api/v1/repositories') return { repositories: [repo], hasMore: false, page: 1 };
    if (path === '/api/v1/repositories/entry')
      return { repository: { ...repo, externalId: options.identity ?? repo.externalId } };
    if (path === '/api/v1/repositories/branches') return { branches: [], hasMore: false, page: 1 };
    if (path === '/api/v1/connectors')
      return {
        connectors: options.transport
          ? [{ connectorId: 'github', operations: [{ id: 'push' }, { id: 'fetch' }] }]
          : []
      };
    if (path === '/api/v1/repository-clones') return { clones: [] };
    throw Error(`Unexpected ${path}`);
  });
  vi.mocked(apiCommand).mockImplementation(async (_path, body) => {
    const input = body as { repository: typeof target | null; expectedRevision: number };
    expect(input.expectedRevision).toBe(project.revision);
    project = {
      ...project,
      revision: project.revision + 1,
      repository: input.repository ?? undefined
    };
    return { project };
  });
}
it('offers the shared repository actions for server projects only when the host advertises transport', async () => {
  repositoryLinkApi({ transport: true });
  show(
    <RepositoryBrowserDialog
      open
      onClose={vi.fn()}
      project={{ id: linkedProjectId, local: false }}
    />
  );
  await screen.findByText('已关联此项目');
  await screen.findByRole('tab', { name: '推送项目' });
  expect(screen.getByRole('tab', { name: '获取更新' })).toBeTruthy();
  expect(apiCommand).not.toHaveBeenCalled();
});

it('reopens the saved repository after verifying identity and preserves the preferred branch', async () => {
  repositoryLinkApi();
  show(
    <RepositoryBrowserDialog
      open
      onClose={vi.fn()}
      project={{ id: linkedProjectId, local: false }}
    />
  );
  await screen.findByText('已关联此项目');
  fireEvent.click(screen.getByRole('button', { name: '管理关联' }));
  expect((screen.getByRole('textbox', { name: '常用远端分支' }) as HTMLInputElement).value).toBe(
    'release/中文'
  );
  expect(screen.queryByRole('tab', { name: '推送项目' })).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: '常用远端分支' }), {
    target: { value: 'next' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存分支' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(`/api/v1/projects/${linkedProjectId}/repository`, {
      expectedRevision: 4,
      repository: { ...target, branch: 'next' }
    })
  );
  fireEvent.click(await screen.findByRole('button', { name: '管理关联' }));
  fireEvent.click(screen.getByRole('button', { name: '取消关联' }));
  await screen.findByText('尚未关联项目仓库');
});
it('refuses to silently reopen a different repository at the saved name', async () => {
  repositoryLinkApi({ identity: 'replacement' });
  show(<RepositoryBrowserDialog open onClose={vi.fn()} project={{ id: linkedProjectId }} />);
  await screen.findByText('关联仓库的身份已变化，请重新选择并确认关联。');
  expect(screen.queryByText('已关联此项目')).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
});
it('keeps unavailable saved connections explicit rather than selecting another account', async () => {
  repositoryLinkApi({ active: false });
  show(<RepositoryBrowserDialog open onClose={vi.fn()} project={{ id: linkedProjectId }} />);
  await screen.findByText('关联的仓库账号不可用，请更新凭据或选择其他账号。');
  expect(apiGet).not.toHaveBeenCalledWith('/api/v1/repositories/entry', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: '取消项目仓库关联' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(`/api/v1/projects/${linkedProjectId}/repository`, {
      expectedRevision: 4,
      repository: null
    })
  );
});
it('does not let a delayed automatic restore replace a manual repository selection', async () => {
  repositoryLinkApi();
  const original = vi.mocked(apiGet).getMockImplementation()!;
  let resolveEntry!: (result: unknown) => void;
  const pending = new Promise((resolve) => {
    resolveEntry = resolve;
  });
  vi.mocked(apiGet).mockImplementation((path, options) =>
    path === '/api/v1/repositories/entry' ? pending : original(path, options)
  );
  show(<RepositoryBrowserDialog open onClose={vi.fn()} project={{ id: linkedProjectId }} />);
  fireEvent.click(await screen.findByText('owner/app'));
  await screen.findByRole('button', { name: '管理关联' });
  resolveEntry({ repository: { ...repo, externalId: 'replacement', description: '迟到的仓库' } });
  await waitFor(() => expect(screen.queryByText('迟到的仓库')).toBeNull());
  expect(screen.queryByText('关联仓库的身份已变化，请重新选择并确认关联。')).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
});
