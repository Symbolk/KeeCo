import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectNavigation } from './ProjectNavigation';
import { PinnedSessions } from './PinnedSessions';
import { PROJECT_DRAG_TYPE, SESSION_DRAG_TYPE } from './sessionOrganization';
import {
  loadSessionDraft,
  saveSessionDraft,
  saveSessionAttachmentRefs,
  loadSessionAttachmentRefs
} from './sessionDraft';
const api = vi.hoisted(() => ({
  list: vi.fn(),
  sessions: vi.fn(),
  detail: vi.fn(),
  assign: vi.fn(),
  changed: vi.fn()
}));
vi.mock('@tlaic/shared/auth', () => ({
  useAuth: () => ({ user: { id: 'owner', tenantId: 'personal' } })
}));
vi.mock('./projectApi', () => ({
  listProjects: api.list,
  listProjectSessions: api.sessions,
  assignSessionProject: api.assign,
  announceProjectsChanged: api.changed,
  projectHref: (id: string) => '/session?project=' + id
}));
vi.mock('./sessionApi', () => ({ getSessionDetail: api.detail }));
const projects = ['a', 'b'].map((id) => ({
  id,
  name: `项目${id}`,
  lifecycle: 'active',
  revision: 1,
  updatedAt: id === 'a' ? '2026-10-10' : '2026-10-09'
}));
function transfer(type: string, id: string, identity = 'personal:owner') {
  return {
    types: [type],
    getData: (key: string) => (key === type ? JSON.stringify({ id, identity }) : ''),
    dropEffect: ''
  };
}
beforeEach(() => {
  api.list.mockResolvedValue({ available: true, projects });
  api.sessions.mockResolvedValue({ sessions: [] });
  api.detail.mockResolvedValue({
    session: { id: 'old', title: '很早的会话', revision: 12, projectId: null, lifecycle: 'open' }
  });
  api.assign.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
function nav() {
  return render(
    <MemoryRouter>
      <ProjectNavigation onOpen={() => {}} />
    </MemoryRouter>
  );
}
it('drops a session into a project with a fresh revision without touching its draft or attachments', async () => {
  saveSessionDraft('owner', 'session:old', '未发送的内容');
  const refs = [
    { fileId: 'uploaded-file', name: '说明.txt', mimeType: 'text/plain', sizeBytes: 10 }
  ];
  saveSessionAttachmentRefs('owner', 'session:old', refs);
  nav();
  const row = (await screen.findByRole('link', { name: '项目a' })).closest(
    '.sess-project-tree-row'
  )!;
  fireEvent.drop(row, { dataTransfer: transfer(SESSION_DRAG_TYPE, 'old') });
  await waitFor(() => expect(api.assign).toHaveBeenCalledWith('old', 'a', 12));
  expect(screen.queryByText('会话已归入「项目a」')).toBeNull();
  expect(loadSessionDraft('owner', 'session:old')).toBe('未发送的内容');
  expect(loadSessionAttachmentRefs('owner', 'session:old')).toEqual(refs);
});
it('collapses the project section and reveals matches during search', async () => {
  const view = nav();
  await screen.findByRole('link', { name: '项目a' });
  const toggle = screen.getByRole('button', { name: '项目' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('link', { name: '项目a' })).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByRole('link', { name: '项目a' })).toBeTruthy();
  fireEvent.click(toggle);
  view.rerender(
    <MemoryRouter>
      <ProjectNavigation onOpen={() => {}} search="项目a" />
    </MemoryRouter>
  );
  expect(screen.getByRole('link', { name: '项目a' })).toBeTruthy();
});
it('ignores files and another account’s drag and explains rejected assignments', async () => {
  api.assign.mockRejectedValue(new Error('当前任务未结束'));
  nav();
  const row = (await screen.findByRole('link', { name: '项目a' })).closest(
    '.sess-project-tree-row'
  )!;
  fireEvent.drop(row, { dataTransfer: transfer(SESSION_DRAG_TYPE, 'old', 'another:owner') });
  fireEvent.drop(row, { dataTransfer: { types: ['Files'], getData: () => '' } });
  expect(api.detail).not.toHaveBeenCalled();
  fireEvent.drop(row, { dataTransfer: transfer(SESSION_DRAG_TYPE, 'old') });
  expect((await screen.findByRole('alert')).textContent).toContain('当前任务未结束');
  expect(api.changed).not.toHaveBeenCalled();
});
it('persists project drag order and restores it when the sidebar remounts', async () => {
  const fixture = nav();
  const row = (await screen.findByRole('link', { name: '项目a' })).closest(
    '.sess-project-tree-row'
  )!;
  fireEvent.drop(row, { dataTransfer: transfer(PROJECT_DRAG_TYPE, 'b') });
  expect(
    JSON.parse(localStorage.getItem('keeco.project.navigation.personal:owner')!)
  ).toMatchObject({ sort: 'manual', order: ['b', 'a'] });
  fixture.unmount();
  nav();
  await screen.findByRole('link', { name: '项目b' });
  const names = [...document.querySelectorAll('.sess-project-tree-name')].map(
    (node) => node.textContent
  );
  expect(names).toEqual(['项目b', '项目a']);
  expect(api.assign).not.toHaveBeenCalled();
});
it('supports keyboard-accessible project move commands', async () => {
  nav();
  fireEvent.click(await screen.findByRole('button', { name: '项目b 的更多操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '上移项目' }));
  expect(
    [...document.querySelectorAll('.sess-project-tree-name')].map((node) => node.textContent)
  ).toEqual(['项目b', '项目a']);
});
it('resolves pinned sessions outside the recent page and retains pins after a read failure', async () => {
  localStorage.setItem('keeco.session.pins.personal:owner', JSON.stringify(['old']));
  const fixture = render(
    <MemoryRouter>
      <PinnedSessions activeId="old" reload={0} search="" onOpen={() => {}} />
    </MemoryRouter>
  );
  const pin = await screen.findByRole('link', { name: '很早的会话' });
  expect(pin.getAttribute('aria-current')).toBe('page');
  api.detail.mockRejectedValue(new Error('offline'));
  fixture.rerender(
    <MemoryRouter>
      <PinnedSessions activeId="old" reload={1} search="" onOpen={() => {}} />
    </MemoryRouter>
  );
  await screen.findByText(/会话暂不可用/);
  expect(JSON.parse(localStorage.getItem('keeco.session.pins.personal:owner')!)).toEqual(['old']);
  fireEvent.click(
    within(screen.getByRole('region', { name: '置顶会话' })).getByRole('button', {
      name: '取消置顶'
    })
  );
  expect(screen.queryByRole('region', { name: '置顶会话' })).toBeNull();
});

it('opens a project context menu and pinned shortcut menu without navigating', async () => {
  nav();
  const project = await screen.findByRole('link', { name: '项目a' });
  fireEvent.contextMenu(project);
  await screen.findByRole('menuitem', { name: '重命名项目' });
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶项目' }));
  const pinned = within(screen.getByRole('region', { name: '置顶项目' }));
  fireEvent.keyDown(pinned.getByRole('link', { name: '项目a' }), { key: 'F10', shiftKey: true });
  fireEvent.click(await screen.findByRole('menuitem', { name: '取消置顶' }));
  expect(screen.queryByRole('region', { name: '置顶项目' })).toBeNull();
});
