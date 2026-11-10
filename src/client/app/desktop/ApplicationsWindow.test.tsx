import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ApplicationsWindow from './ApplicationsWindow';
import { applicationCatalog } from '../../shared/applications/catalog';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), scopes: vi.fn() }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: mocks.auth }));
vi.mock('../../shared/auth/useManagementScopes', () => ({ useManagementScopes: mocks.scopes }));

function Destination() {
  const location = useLocation();
  return <output aria-label="导航落点">{location.pathname + location.search}</output>;
}

function setup(catalogPreview = false) {
  return render(
    <MemoryRouter initialEntries={['/applications']}>
      <DesktopWindowProvider
        value={{
          embedded: true,
          catalogPreview,
          setCloseWarning: vi.fn(),
          preservesDestination: () => false
        }}
      >
        <Routes>
          <Route path="/applications" element={<ApplicationsWindow />} />
          <Route path="*" element={<Destination />} />
        </Routes>
      </DesktopWindowProvider>
    </MemoryRouter>
  );
}

const systemAdmin = {
  status: 'authenticated',
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: '管理员',
    roles: ['system_admin'],
    productSurface: 'web'
  }
};
const tenantAdmin = {
  status: 'authenticated',
  user: {
    id: 'user-2',
    tenantId: 'tenant-2',
    name: '租户管理员',
    roles: ['tenant_admin'],
    productSurface: 'web'
  }
};
const anonymous = { status: 'anonymous', user: null };

beforeEach(() => {
  localStorage.clear();
  mocks.auth.mockReturnValue(systemAdmin);
  mocks.scopes.mockImplementation(() => {
    const user = mocks.auth().user;
    return {
      scopes: user
        ? [
            { tenantId: user.tenantId, roles: user.roles },
            ...(user.roles.includes('system_admin') ? [{ tenantId: '', roles: user.roles }] : [])
          ]
        : [],
      loading: false,
      error: false
    };
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('ApplicationsWindow（“更多”窗口）', () => {
  it('does not show platform apps from ordinary login roles when no platform grant exists', () => {
    mocks.scopes.mockReturnValue({
      scopes: [{ tenantId: 'enterprise', roles: ['system_admin'] }],
      error: false
    });
    setup();
    expect(screen.queryByRole('button', { name: /^AI 资源供给/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^模型与供应商/ })).toBeTruthy();
  });
  it('keeps management out of application mode despite admin roles', () => {
    mocks.auth.mockReturnValue({
      ...systemAdmin,
      user: { ...systemAdmin.user, productSurface: 'application' }
    });
    setup();
    expect(screen.queryByRole('region', { name: 'AI 与应用管理' })).toBeNull();
    expect(screen.queryByRole('region', { name: '组织与空间' })).toBeNull();
    expect(screen.getByRole('region', { name: '个人中心' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '工作应用' })).toBeTruthy();
  });
  it('puts work and personal entries before functional management groups', () => {
    setup();
    expect(
      screen.getAllByRole('region').map((section) => section.getAttribute('aria-label'))
    ).toEqual([
      '工作应用',
      '个人中心',
      '运营总览',
      '组织与空间',
      'AI 与应用管理',
      '成本与用量',
      '运行与审计',
      '网站与准入'
    ]);
    expect(within(screen.getByRole('region', { name: '工作应用' })).getByText('会话')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: '运营总览' })).getByText('工作区总览')
    ).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'AI 与应用管理' })).getByText('模型与供应商')
    ).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: '组织与空间' })).getByRole('button', {
        name: /^租户 \/ 工作区/
      })
    ).toBeTruthy();
  });

  it('filters global applications within mixed groups and omits empty groups', () => {
    mocks.auth.mockReturnValue(tenantAdmin);
    setup();
    expect(screen.getByRole('button', { name: /^工作区总览/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^组织与访问/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^平台总览/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^租户 \/ 工作区/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^AI 资源供给/ })).toBeNull();
    expect(screen.queryByRole('region', { name: '网站与准入' })).toBeNull();
  });

  it('opens a management application at its first accessible page with tenant scope', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: /^工作区总览/ }));
    expect(screen.getByRole('status', { name: '导航落点' }).textContent).toBe('/tenant');
  });

  it('marks fully pending applications as 待接通', () => {
    setup();
    const platform = screen.getByRole('region', { name: '运行与审计' });
    // 锚定卡片按钮：固定按钮的 aria-label 以“固定”开头，不能误匹配。
    const auditCard = within(platform)
      .getAllByRole('button', { name: /^平台审计/ })
      .find((button) => button.classList.contains('applications-window-card'));
    expect(auditCard?.textContent).toContain('待接通');
  });

  it('searches submenus by alias and navigates to the page with tenant scope', () => {
    setup();
    const input = screen.getByRole('searchbox', { name: '搜索应用与菜单' });
    fireEvent.change(input, { target: { value: '语音' } });
    const option = screen.getByRole('option', { name: /语音识别/ });
    expect(option.textContent).toContain('AI 与应用管理 → 模型与供应商 → 语音识别');
    fireEvent.click(option);
    expect(screen.getByRole('status', { name: '导航落点' }).textContent).toBe(
      '/tenant/speech-recognition'
    );
  });

  it('finds restored platform and tenant sandbox entries and identifies pending state', () => {
    setup();
    const input = screen.getByRole('searchbox', { name: '搜索应用与菜单' });
    fireEvent.change(input, { target: { value: '沙箱' } });
    expect(screen.getAllByRole('option', { name: /Sandbox 治理/ })).toHaveLength(2);
    expect(
      screen.getByRole('option', { name: /运行与审计 → 当前工作区 · 运行与运维 → Sandbox 治理/ })
        .textContent
    ).toContain('待接通');
    expect(
      screen.getByRole('option', { name: /运行与审计 → 全局 · 运行与运维 → Sandbox 治理/ })
        .textContent
    ).toContain('待接通');
  });

  it('pins applications to 常用 and persists the preference per account', async () => {
    const view = setup();
    fireEvent.click(
      within(screen.getByRole('region', { name: '运营总览' })).getByRole('button', {
        name: '固定工作区总览到常用区'
      })
    );
    const stored = JSON.parse(localStorage.getItem('keeco.desktop.menuPreferences.v1') ?? '{}');
    expect(stored['tenant-1:user-1'].pinned).toEqual(['tenant.overview']);
    expect(screen.getByRole('region', { name: '常用' }).textContent).toContain('工作区总览');
    expect(
      screen
        .getAllByRole('region')
        .slice(0, 3)
        .map((section) => section.getAttribute('aria-label'))
    ).toEqual(['工作应用', '个人中心', '常用']);

    // 重新挂载（模拟重新打开窗口）后常用区仍在。
    view.unmount();
    mocks.auth.mockReturnValue(systemAdmin);
    render(
      <MemoryRouter initialEntries={['/applications']}>
        <Routes>
          <Route path="/applications" element={<ApplicationsWindow />} />
          <Route path="*" element={<Destination />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() =>
      expect(screen.getByRole('region', { name: '常用' }).textContent).toContain('工作区总览')
    );
  });

  it('filters protected submenus even when their parent application is visible', () => {
    mocks.auth.mockReturnValue({
      status: 'authenticated',
      user: { id: 'owner', tenantId: 'tenant-1', roles: ['team_owner'], productSurface: 'web' }
    });
    setup();
    const input = screen.getByRole('searchbox', { name: '搜索应用与菜单' });
    fireEvent.change(input, { target: { value: '配额' } });
    expect(screen.queryByRole('option', { name: /预算与配额/ })).toBeNull();
    fireEvent.change(input, { target: { value: '沙箱' } });
    expect(screen.queryByRole('option', { name: /Sandbox 治理/ })).toBeNull();
    fireEvent.change(input, { target: { value: '用量分析' } });
    expect(screen.getByRole('option', { name: /成本与用量 → 成本与治理 → 用量分析/ })).toBeTruthy();
  });

  it('shows work applications but no management groups for anonymous visitors', () => {
    mocks.auth.mockReturnValue(anonymous);
    setup();
    expect(screen.getByRole('region', { name: '工作应用' })).toBeTruthy();
    expect(
      screen.getAllByRole('region').map((section) => section.getAttribute('aria-label'))
    ).toEqual(['工作应用', '个人中心']);
    expect(screen.queryByRole('button', { name: /^个人中心/ })).toBeNull();
  });
  it.each([
    [applicationCatalog.files.name, '/files', '工作资料'],
    ['系统设置', '/settings', '系统设置']
  ])(
    'finds and opens the visible %s application for anonymous visitors',
    (name, destination, keyword) => {
      mocks.auth.mockReturnValue(anonymous);
      setup();
      fireEvent.change(screen.getByRole('searchbox', { name: '搜索应用与菜单' }), {
        target: { value: keyword }
      });
      fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
      expect(screen.getByRole('status', { name: '导航落点' }).textContent).toBe(destination);
    }
  );

  it('does not expose management through anonymous catalog preview', () => {
    mocks.auth.mockReturnValue(anonymous);
    setup(true);
    expect(screen.getAllByRole('region')).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'AI 与应用管理' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索应用与菜单' }), {
      target: { value: '语音' }
    });
    expect(screen.queryByRole('option', { name: /语音识别/ })).toBeNull();
  });

  it('supports keyboard selection over search results (arrows + Enter)', () => {
    setup();
    const input = screen.getByRole('searchbox', { name: '搜索应用与菜单' });
    fireEvent.change(input, { target: { value: '模型' } });
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(input.closest('.applications-window')!, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(input.closest('.applications-window')!, { key: 'Enter' });
    const destination = screen.getByRole('status', { name: '导航落点' }).textContent;
    expect(destination?.startsWith('/tenant/') || destination?.startsWith('/center/')).toBe(true);
  });
});
