import { App as AntApp } from 'antd';
import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { useEffect, useState } from 'react';
import {
  createMemoryRouter,
  RouterProvider,
  Link,
  useLocation,
  type RouteObject
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DesktopWorkspace from './DesktopWorkspace';
import { useDesktopWindow } from '../../shared/workspace/DesktopWindowContext';

vi.mock('@tlaic/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'user', tenantId: 'tenant' } })
}));
vi.mock('../desktop/DesktopHome', () => ({
  default: () => (
    <main aria-label="桌面">
      <Link to="/knowledge">打开知识库</Link>
      <Link to="/matters">打开任务</Link>
      <Link to="/settings">打开设置</Link>
    </main>
  )
}));
vi.mock('../../shared/systemAppearance/preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/systemAppearance/preferences')>()),
  useDesktopStyle: () => ({ style: 'macos' })
}));
function Editor({ name }: { name: string }) {
  const [draft, setDraft] = useState('');
  const location = useLocation();
  const desktopWindow = useDesktopWindow();
  useEffect(() => {
    desktopWindow?.setCloseWarning(draft ? '有未保存内容' : undefined);
  }, [draft, desktopWindow]);
  return (
    <div>
      <label>
        {name}草稿
        <input value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <output aria-label={`${name}地址`}>{location.pathname + location.search}</output>
      <Link to="/knowledge?id=second">打开另一知识库</Link>
    </div>
  );
}
function setup(initial = '/') {
  const routes: RouteObject[] = [
    { path: '/', element: <div /> },
    { path: '/knowledge', element: <Editor name="知识库" /> },
    { path: '/matters', element: <Editor name="任务" /> },
    { path: '/settings', element: <Editor name="设置" /> }
  ];
  const router = createMemoryRouter(
    [{ element: <DesktopWorkspace routes={routes} />, children: routes }],
    { initialEntries: [initial] }
  );
  render(
    <AntApp>
      <RouterProvider router={router} />
    </AntApp>
  );
  return router;
}
afterEach(cleanup);

describe('desktop application windows', () => {
  it('keeps the macOS app dock available to open and restore running applications', async () => {
    setup();
    const dock = screen.getByRole('navigation', { name: '桌面应用栏' });
    const knowledge = within(dock).getByRole('button', { name: '打开知识库' });
    fireEvent.click(knowledge);
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '从应用栏恢复的草稿' }
    });
    expect(knowledge.getAttribute('aria-pressed')).toBe('true');
    expect(within(knowledge).getByLabelText('已打开')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    expect(knowledge.getAttribute('aria-pressed')).toBe('false');
    expect(within(knowledge).getByLabelText('已打开')).toBeTruthy();
    fireEvent.click(knowledge);
    expect(
      ((await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement).value
    ).toBe('从应用栏恢复的草稿');
    expect(screen.getAllByRole('region', { name: '知识库窗口' })).toHaveLength(1);
  });
  it('preserves each application draft and scoped location while switching or minimizing', async () => {
    setup();
    fireEvent.click(screen.getByRole('link', { name: '打开知识库' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '尚未保存的知识草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    fireEvent.click(screen.getByRole('link', { name: '打开任务' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '任务草稿' }), {
      target: { value: '任务草稿' }
    });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '已打开的应用' })).getByRole('button', {
        name: '知识库'
      })
    );
    expect(
      ((await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement).value
    ).toBe('尚未保存的知识草稿');
    expect(screen.getByLabelText('知识库地址').textContent).toBe('/knowledge');
    expect(screen.queryByRole('textbox', { name: '任务草稿' })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '已打开的应用' })).getByRole('button', {
        name: '任务'
      })
    );
    expect(
      ((await screen.findByRole('textbox', { name: '任务草稿' })) as HTMLInputElement).value
    ).toBe('任务草稿');
  });
  it('opens deep links in an application window and supports maximize and restore', async () => {
    setup('/knowledge?id=first');
    const panel = await screen.findByRole('region', { name: '知识库窗口' });
    expect(screen.getByLabelText('知识库地址').textContent).toBe('/knowledge?id=first');
    fireEvent.click(screen.getByRole('button', { name: '最大化窗口' }));
    expect(panel.className).toContain('is-maximized');
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    expect(panel.className).not.toContain('is-maximized');
  });
  it('closes a window only after confirming its unsaved changes', async () => {
    setup('/knowledge');
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭知识库窗口' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('有未保存内容')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭窗口' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '知识库窗口' })).toBeNull());
    expect(screen.getByRole('main', { name: '桌面' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '已打开的应用' })).toBeNull();
  });
  it('restores a minimized window from its app button instead of mounting another instance', async () => {
    setup('/settings');
    await screen.findByRole('textbox', { name: '设置草稿' });
    fireEvent.click(screen.getByRole('button', { name: '收起系统设置窗口' }));
    fireEvent.click(screen.getByRole('link', { name: '打开设置' }));
    await screen.findByRole('textbox', { name: '设置草稿' });
    expect(screen.getAllByRole('region', { name: '系统设置窗口' })).toHaveLength(1);
  });
});
