import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ProjectView } from '@keeco/contracts';
import { ProjectFolderSettings } from './ProjectFolderSettings';
const api = vi.hoisted(() => ({ choose: vi.fn(), update: vi.fn(), announce: vi.fn() }));
vi.mock('./ProjectControls', () => ({
  projectMessage: (error: Error) => error.message,
  useProjectsCatalog: () => ({ localFoldersAvailable: true })
}));
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  chooseProjectFolder: api.choose,
  updateProjectFolder: api.update,
  announceProjectsChanged: api.announce
}));
const project: ProjectView = {
  id: 'project',
  name: '项目',
  description: '',
  revision: 3,
  lifecycle: 'active',
  sessionCount: 0,
  createdAt: '',
  updatedAt: ''
};
beforeEach(() => {
  vi.clearAllMocks();
  api.choose.mockResolvedValue({
    selection: { path: '/selected', token: 'host-token', name: 'selected' }
  });
  api.update.mockResolvedValue({
    project: { ...project, revision: 4, localFolder: { path: '/selected' } }
  });
});
it.each([false, true])(
  'saves a host-selected association only on save (existing: %s)',
  async (linked) => {
    const current = linked ? { ...project, localFolder: { path: '/old' } } : project;
    const changed = vi.fn();
    const event = vi.fn();
    window.addEventListener('keeco-project-folder-changed', event);
    try {
      render(<ProjectFolderSettings project={current} onChanged={changed} onBrowse={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: linked ? '更换文件夹' : '关联文件夹' }));
      await screen.findByText('/selected');
      expect(api.update).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() =>
        expect(changed).toHaveBeenCalledWith(
          expect.objectContaining({ revision: 4, localFolder: { path: '/selected' } })
        )
      );
      expect(api.update).toHaveBeenCalledWith(current, 'host-token');
      expect(api.announce).toHaveBeenCalledOnce();
      expect(event).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('keeco-project-folder-changed', event);
    }
  }
);
it('preserves the old binding when the picker is canceled or saving fails', async () => {
  api.choose.mockResolvedValueOnce({ selection: null });
  api.update.mockRejectedValueOnce(new Error('任务尚未结束'));
  const changed = vi.fn();
  render(
    <ProjectFolderSettings
      project={{ ...project, localFolder: { path: '/old' } }}
      onChanged={changed}
      onBrowse={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '更换文件夹' }));
  await waitFor(() => expect(api.choose).toHaveBeenCalledOnce());
  expect(api.update).not.toHaveBeenCalled();
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '更换文件夹' }) as HTMLButtonElement).disabled).toBe(
      false
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '更换文件夹' }));
  fireEvent.click(await screen.findByRole('button', { name: '保存' }));
  await screen.findAllByText('任务尚未结束');
  expect(changed).not.toHaveBeenCalled();
  expect(api.announce).not.toHaveBeenCalled();
  expect(screen.getByText('/old')).toBeTruthy();
});
it('confirms unlinking and submits null with the current revision', async () => {
  const current = { ...project, localFolder: { path: '/old' } };
  const changed = vi.fn();
  api.update.mockResolvedValueOnce({ project: { ...project, revision: 4 } });
  render(<ProjectFolderSettings project={current} onChanged={changed} onBrowse={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '取消关联' }));
  expect(api.update).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '确认' }));
  await waitFor(() => expect(api.update).toHaveBeenCalledWith(current, null));
  expect(changed).toHaveBeenCalledWith({ ...project, revision: 4 });
});
