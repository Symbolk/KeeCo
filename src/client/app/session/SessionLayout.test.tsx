import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useOutletContext } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import SessionLayout, { type SessionLayoutContext } from './SessionLayout';
const appearance = vi.hoisted(() => ({ style: 'ios', compact: true }));
vi.mock('./projectApi', () => ({ listProjects: async () => ({ available: false, projects: [] }) }));
vi.mock('../../shared/systemAppearance/preferences', () => ({ useDesktopStyle: () => appearance }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'test', tenantId: 'test' } }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('./sessionApi', () => ({
  listSessions: async () => ({
    sessions: [{ id: 'one', title: '测试会话', updatedAt: '2026-10-04', lifecycle: 'open' }]
  })
}));
function Content() {
  const { toggleHistory } = useOutletContext<SessionLayoutContext>();
  return (
    <>
      <button onClick={toggleHistory}>打开历史</button>
      <textarea
        aria-label="局部编辑器"
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      />
    </>
  );
}
function Fixture() {
  return (
    <MemoryRouter initialEntries={['/session']}>
      <Routes>
        <Route element={<SessionLayout />}>
          <Route path="/session" element={<Content />} />
          <Route path="/session/:id" element={<Content />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  appearance.style = 'ios';
  appearance.compact = true;
});
it('lets the focused editor consume Ctrl+K before opening session search', async () => {
  appearance.style = 'web';
  appearance.compact = false;
  render(<Fixture />);
  await screen.findByRole('link', { name: '测试会话' });
  fireEvent.keyDown(screen.getByRole('textbox', { name: '局部编辑器' }), {
    key: 'k',
    ctrlKey: true
  });
  expect(screen.queryByRole('dialog', { name: '搜索会话' })).toBeNull();
  fireEvent.keyDown(screen.getByText('打开历史'), { key: 'k', ctrlKey: true });
  expect(await screen.findByRole('dialog', { name: '搜索会话' })).toBeTruthy();
});
it('collapses unassigned history independently and opens a scoped search dialog', async () => {
  appearance.style = 'web';
  appearance.compact = false;
  render(<Fixture />);
  await screen.findByRole('link', { name: '测试会话' });
  const toggle = screen.getByRole('button', { name: '未归入项目' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('link', { name: '测试会话' })).toBeNull();
  expect(screen.getByRole('button', { name: '项目' }).getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(toggle);
  expect(screen.getByRole('link', { name: '测试会话' })).toBeTruthy();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: '搜索会话' }));
  const dialog = await screen.findByRole('dialog', { name: '搜索会话' });
  expect(
    within(dialog).getByRole('combobox', { name: '搜索工作空间内容' }).getAttribute('placeholder')
  ).toBe('搜索会话');
  expect(within(dialog).queryByRole('combobox', { name: '搜索范围' })).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});
it.each(['ios', 'android'])(
  'closes the %s drawer after selecting a conversation and restores the content',
  async (style) => {
    appearance.style = style;
    const { container } = render(<Fixture />);
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
    fireEvent.click(screen.getByText('打开历史'));
    const nav = screen.getByRole('navigation', { name: '会话历史' });
    expect(container.querySelector('.sess-main')?.hasAttribute('inert')).toBe(true);
    fireEvent.click(await within(nav).findByRole('link', { name: '测试会话' }));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull());
    expect(container.querySelector('.sess-main')?.hasAttribute('inert')).toBe(false);
    fireEvent.click(screen.getByText('打开历史'));
    fireEvent.click(screen.getByRole('button', { name: '关闭会话历史' }));
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
  }
);
it('closes the desktop sidebar when the viewport becomes compact', async () => {
  appearance.style = 'web';
  appearance.compact = false;
  const { rerender } = render(<Fixture />);
  await screen.findByRole('link', { name: '测试会话' });
  appearance.style = 'android';
  appearance.compact = true;
  await act(async () => rerender(<Fixture />));
  expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
});
