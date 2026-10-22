import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreateProjectDialog, ProjectPicker } from './ProjectControls';

const layout = vi.hoisted(() => ({ openProjectFiles: vi.fn() }));
vi.mock('./SessionLayout', () => ({ useSharedSessionLayout: () => layout }));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  choose: vi.fn(),
  createFolder: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  branches: vi.fn(),
  changeBranch: vi.fn(),
  workspace: vi.fn()
}));
vi.mock('./projectApi', async (original) => ({
  ...(await original<typeof import('./projectApi')>()),
  listProjects: api.list,
  chooseProjectFolder: api.choose,
  createFolderProject: api.createFolder,
  createProject: api.create,
  getProject: api.get,
  getProjectWorkspace: api.workspace,
  getProjectBranches: api.branches,
  changeProjectBranch: api.changeBranch
}));
beforeEach(() => {
  vi.clearAllMocks();
  api.branches.mockResolvedValue({ current: null, branches: [], revision: 'a'.repeat(64) });
  api.list.mockResolvedValue({ available: true, localFoldersAvailable: true, projects: [] });
  api.choose.mockResolvedValue({
    selection: { token: 'host-selection', path: '/code/project', name: 'project' }
  });
  api.createFolder.mockResolvedValue({ project: { id: 'server-project', name: 'project' } });
});
afterEach(cleanup);

it('keeps project creation in the selector menu without projects', async () => {
  render(<ProjectPicker projectId={null} onSelect={vi.fn()} />);
  expect(screen.getByRole('button', { name: '选择项目' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '新建项目' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
  fireEvent.click(await screen.findByRole('button', { name: '新建项目' }));
  expect(await screen.findByRole('button', { name: /从本地文件夹创建/ })).toBeTruthy();
});

it('uses the host selection token, preserves the proposed folder name and returns the server ID', async () => {
  const onCreated = vi.fn();
  render(<CreateProjectDialog open onClose={vi.fn()} onCreated={onCreated} useImmediately />);
  fireEvent.click(await screen.findByRole('button', { name: /从本地文件夹创建/ }));
  expect(await screen.findByText('/code/project')).toBeTruthy();
  expect((screen.getByRole('textbox', { name: '项目名称' }) as HTMLInputElement).value).toBe(
    'project'
  );
  fireEvent.click(screen.getByRole('button', { name: /创建并使用/ }));
  await waitFor(() =>
    expect(onCreated).toHaveBeenCalledWith({ id: 'server-project', name: 'project' })
  );
  expect(api.createFolder).toHaveBeenCalledWith(
    expect.objectContaining({ selectionToken: 'host-selection', name: 'project' })
  );
  expect(api.createFolder.mock.calls[0]![0]).not.toHaveProperty('path');
  expect(api.create).not.toHaveBeenCalled();
});

it('does not create a project when the native folder picker is canceled', async () => {
  api.choose.mockResolvedValue({ selection: null });
  render(<CreateProjectDialog open onClose={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /从本地文件夹创建/ }));
  await waitFor(() => expect(api.choose).toHaveBeenCalledOnce());
  expect(api.createFolder).not.toHaveBeenCalled();
  expect(api.create).not.toHaveBeenCalled();
});

it('shows ordinary project creation without advertising a folder picker on online backends', async () => {
  api.list.mockResolvedValue({ available: true, projects: [] });
  render(<CreateProjectDialog open onClose={vi.fn()} onCreated={vi.fn()} />);
  await waitFor(() => expect(api.list).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /从本地文件夹创建/ })).toBeNull();
  expect(screen.getByRole('button', { name: '创建项目' })).toBeTruthy();
});

it.each([false, true])(
  'opens project files from the project menu (local folder: %s)',
  async (local) => {
    const project = {
      id: 'project',
      name: '当前项目',
      lifecycle: 'active',
      ...(local ? { localFolder: { path: '/selected/project' } } : {})
    };
    api.get.mockResolvedValue({ project });
    render(<ProjectPicker projectId="project" onSelect={vi.fn()} />);
    await screen.findByText('当前项目');
    expect(await screen.findByText('当前设备')).toBeTruthy();
    expect(screen.queryByText('/selected/project')).toBeNull();
    expect(screen.queryByRole('button', { name: '浏览项目文件' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    const button = await screen.findByRole('button', { name: '浏览项目文件' });
    expect(screen.getAllByRole('button', { name: '浏览项目文件' })).toHaveLength(1);
    fireEvent.click(button);
    expect(layout.openProjectFiles).toHaveBeenCalledWith('project', '当前项目');
  }
);

const localProject = {
  id: 'project',
  name: '当前项目',
  lifecycle: 'active',
  localFolder: { path: '/selected/project' }
};
const branchReview = {
  current: 'main',
  head: 'b'.repeat(40),
  revision: 'a'.repeat(64),
  truncated: false,
  branches: [
    { name: 'main', commit: 'b'.repeat(40), checkedOutElsewhere: false },
    { name: 'feature', commit: 'b'.repeat(40), checkedOutElsewhere: false }
  ]
};

it('shows only the current branch and switches through the existing branch list', async () => {
  api.get.mockResolvedValue({ project: localProject });
  api.branches.mockResolvedValue(branchReview);
  api.changeBranch.mockImplementation(async () => {
    api.branches.mockResolvedValue({ ...branchReview, current: 'feature' });
    return { branch: 'feature', head: branchReview.head };
  });
  render(<ProjectPicker projectId="project" onSelect={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '当前分支：main，切换分支' }));
  expect(
    (await screen.findByRole('button', { name: '切换到 main' })).getAttribute('aria-current')
  ).toBe('true');
  expect(screen.queryByText(/个变更/)).toBeNull();
  expect(screen.queryByLabelText('搜索或创建分支')).toBeNull();
  fireEvent.change(screen.getByLabelText('搜索分支'), { target: { value: 'new-branch' } });
  expect(screen.queryByRole('button', { name: /创建并切换/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('搜索分支'), { target: { value: 'feature' } });
  fireEvent.click(screen.getByRole('button', { name: '切换到 feature' }));
  await screen.findByRole('button', { name: '当前分支：feature，切换分支' });
  expect(api.changeBranch).toHaveBeenCalledWith('project', {
    action: 'switch',
    name: 'feature',
    expectedRevision: branchReview.revision
  });
  expect(api.workspace).not.toHaveBeenCalled();
});

it.each(['empty', 'unavailable', 'loading'])('hides the branch control when %s', async (state) => {
  api.get.mockResolvedValue({ project: localProject });
  if (state === 'unavailable') api.branches.mockRejectedValue(new Error('不是 Git 仓库'));
  if (state === 'loading') api.branches.mockReturnValue(new Promise(() => {}));
  render(<ProjectPicker projectId="project" onSelect={vi.fn()} />);
  await screen.findByText('当前项目');
  await waitFor(() => expect(api.branches).toHaveBeenCalledWith('project'));
  expect(screen.queryByRole('button', { name: /切换分支/ })).toBeNull();
  expect(screen.queryByText(/正在读取 Git|不是 Git 仓库|个变更/)).toBeNull();
});

it('refreshes the active branch after external changes and hides the control when branches disappear', async () => {
  api.get.mockResolvedValue({ project: localProject });
  api.branches.mockResolvedValue(branchReview);
  render(<ProjectPicker projectId="project" onSelect={vi.fn()} />);
  await screen.findByRole('button', { name: '当前分支：main，切换分支' });
  api.branches.mockResolvedValue({ ...branchReview, current: 'feature' });
  act(() => window.dispatchEvent(new Event('focus')));
  await screen.findByRole('button', { name: '当前分支：feature，切换分支' });
  api.branches.mockResolvedValue({ ...branchReview, current: null, branches: [] });
  act(() =>
    window.dispatchEvent(new CustomEvent('keeco-project-files-changed', { detail: 'project' }))
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: /切换分支/ })).toBeNull());
});
