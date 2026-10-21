import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreateProjectDialog, ProjectPicker } from './ProjectControls';

const layout = vi.hoisted(() => ({ openProjectFiles: vi.fn() }));
vi.mock('./SessionLayout', () => ({ useSharedSessionLayout: () => layout }));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  choose: vi.fn(),
  createFolder: vi.fn(),
  create: vi.fn(),
  get: vi.fn()
}));
vi.mock('./projectApi', async (original) => ({
  ...(await original<typeof import('./projectApi')>()),
  listProjects: api.list,
  chooseProjectFolder: api.choose,
  createFolderProject: api.createFolder,
  createProject: api.create,
  getProject: api.get,
  getProjectWorkspace: async () => ({ status: { exitCode: 1 } })
}));
beforeEach(() => {
  vi.clearAllMocks();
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
    expect(screen.queryByRole('button', { name: '浏览项目文件' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    const button = await screen.findByRole('button', { name: '浏览项目文件' });
    expect(screen.getAllByRole('button', { name: '浏览项目文件' })).toHaveLength(1);
    fireEvent.click(button);
    expect(layout.openProjectFiles).toHaveBeenCalledWith('project', '当前项目');
  }
);
