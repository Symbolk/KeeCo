import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProjectBreadcrumb } from './SessionProjectBreadcrumb';

const api = vi.hoisted(() => ({ sessions: vi.fn() }));
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  getProject: async () => ({ project: { name: '产品发布' } }),
  listProjectSessions: api.sessions,
  projectHref: (id: string) => '/session?project=' + id
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('shows the project before the session and navigates through its loaded session list', async () => {
  api.sessions.mockResolvedValue({ sessions: [{ id: 'other', title: '发布复盘' }] });
  render(
    <MemoryRouter initialEntries={['/session/current']}>
      <Routes>
        <Route
          path="/session/current"
          element={
            <SessionProjectBreadcrumb projectId="project" sessionId="current">
              发布计划
            </SessionProjectBreadcrumb>
          }
        />
        <Route path="/session/other" element={<p>已切换会话</p>} />
      </Routes>
    </MemoryRouter>
  );
  const project = await screen.findByRole('link', { name: '产品发布' });
  expect(project.getAttribute('href')).toBe('/session?project=project');
  expect(api.sessions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '切换项目会话' }));
  fireEvent.click(await screen.findByRole('link', { name: '发布复盘' }));
  expect(screen.getByText('已切换会话')).toBeTruthy();
});
it('shows a failed list request and retries when reopened', async () => {
  api.sessions
    .mockRejectedValueOnce(new Error('会话读取失败'))
    .mockResolvedValueOnce({ sessions: [] });
  render(
    <MemoryRouter>
      <SessionProjectBreadcrumb projectId="project" sessionId="current">
        发布计划
      </SessionProjectBreadcrumb>
    </MemoryRouter>
  );
  const trigger = screen.getByRole('button', { name: '切换项目会话' });
  fireEvent.click(trigger);
  await screen.findByText('会话读取失败');
  fireEvent.click(trigger);
  fireEvent.click(trigger);
  await screen.findByText('暂无会话');
});
