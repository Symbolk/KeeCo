import { setupI18n } from '../../shared/i18n';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, type Location } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceMobileNav } from './WorkspaceMobileNav';
import { useNativeBackIntentController } from '../../shared/hooks/useNativeBackIntent';

/**
 * Phone bottom navigation (mobile navigation design, 2026-10-23). These pin
 * the REAL routing contract: the three first-level groups select the same
 * application authority the desktop rail uses (no second catalog, no second
 * surface cache — retained surfaces and activation are the host's), the 应用
 * sheet derives from `desktopApplications` with search, 我的 keeps its stable
 * group name for guests and hosts the real login action inside the sheet, and
 * the bar yields to the soft keyboard instead of covering the composer.
 */

const state = vi.hoisted(() => ({
  compact: true,
  signedIn: true,
  keyboardOpen: false,
  requestLogin: vi.fn(),
  toggleHistory: vi.fn(),
  beforeNavigateAllows: true,
  layoutPresent: true,
  activate: vi.fn()
}));

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: state.signedIn ? 'authenticated' : 'guest',
    user: state.signedIn ? { id: 'user', tenantId: 'tenant', name: '成员' } : null
  }),
  useAuthChallenge: () => ({ requestLogin: state.requestLogin })
}));
vi.mock('../../shared/hooks/useCompactViewport', () => ({
  useCompactViewport: () => state.compact
}));
vi.mock('../../shared/hooks/useMobileKeyboardOpen', () => ({
  useMobileKeyboardOpen: () => state.keyboardOpen
}));
vi.mock('../session/SessionLayout', async (original) => ({
  ...(await original<typeof import('../session/SessionLayout')>()),
  useSharedSessionLayout: () =>
    state.layoutPresent
      ? {
          historyOpen: false,
          toggleHistory: state.toggleHistory,
          beforeNavigate: () => state.beforeNavigateAllows
        }
      : undefined
}));

const retainedSession: Location = {
  pathname: '/session/one',
  search: '',
  hash: '',
  state: { restore: true },
  key: 'session-one'
};

/** Fake native carrier driving the REAL back-intent receive path. */
const backHarness = vi.hoisted(() => ({
  calls: [] as Array<{ operation: string; payload: Record<string, unknown> | null }>,
  listeners: [] as Array<(event: unknown) => void>
}));

function installBackCarrier(): void {
  const carrier = {
    request: (envelope: {
      key: string;
      operation: string;
      payload: Record<string, unknown> | null;
    }) => {
      backHarness.calls.push({ operation: envelope.operation, payload: envelope.payload });
      return Promise.resolve({
        kind: 'result',
        protocol: { major: 1, minor: 4 },
        key: envelope.key,
        result: { acknowledged: true }
      });
    },
    onEvent: (listener: (event: unknown) => void) => {
      backHarness.listeners.push(listener);
      return () => {
        const at = backHarness.listeners.indexOf(listener);
        if (at >= 0) backHarness.listeners.splice(at, 1);
      };
    }
  };
  vi.stubGlobal('__keecoNativeBridge', carrier);
}

/**
 * One DISTINCT physical press = one FRESH host token (a repeated token would
 * be a duplicate delivery, which replays the stored answer instead of
 * dispatching a second press). `issuedAt` rides every intent (v1.4).
 */
function pushHardwareBack(requestId: string): void {
  for (const listener of [...backHarness.listeners]) {
    listener({ kind: 'navigation.back', requestId, issuedAt: Date.now() });
  }
}

function NativeBackFixture() {
  useNativeBackIntentController();
  return (
    <MemoryRouter initialEntries={['/']}>
      <WorkspaceMobileNav
        surfaces={[{ id: 'session', location: retainedSession }]}
        activateApplication={state.activate}
      />
    </MemoryRouter>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="当前地址">{location.pathname}</output>;
}

function setupAt(path: string) {
  const { container } = render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceMobileNav
        surfaces={[{ id: 'session', location: retainedSession }]}
        activateApplication={state.activate}
      />
      <LocationProbe />
    </MemoryRouter>
  );
  // This TestingLibrary setup computes an EMPTY accessible name for elements
  // hidden from the accessibility tree, so a role+name query cannot find the
  // keyboard-hidden bar even with hidden: true. Query the container for the
  // labeled nav directly — it stays inspectable in BOTH states, and the first
  // test pins that the ACCESSIBLE name survives while the bar is visible.
  const bar = container.querySelector('nav[aria-label="主导航"]') as HTMLElement | null;
  if (bar === null) throw new Error('主导航 bar is missing');
  return bar;
}

beforeEach(() => {
  state.compact = true;
  state.signedIn = true;
  state.keyboardOpen = false;
  state.layoutPresent = true;
  state.beforeNavigateAllows = true;
  state.requestLogin.mockClear();
  state.toggleHistory.mockClear();
  state.activate.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  backHarness.calls = [];
  backHarness.listeners = [];
});

describe('phone bottom navigation groups', () => {
  it('labels every tab with text and marks exactly one group current', () => {
    for (const [path, current] of [
      ['/', '会话'],
      ['/session/one', '会话'],
      ['/files', '应用'],
      ['/market/agents', '应用'],
      ['/settings', '我的'],
      ['/profile', '我的']
    ] as const) {
      cleanup();
      const bar = setupAt(path);
      // While VISIBLE the bar keeps its accessible name (the helper's
      // container query must not hide a lost label).
      expect(screen.getByRole('navigation', { name: '主导航' })).toBe(bar);
      const sessions = within(bar).getByRole('link', { name: '会话' });
      const applications = within(bar).getByRole('button', { name: '全部应用' });
      const account = within(bar).getByRole('button', { name: '个人中心' });
      expect(sessions.getAttribute('aria-current')).toBe(current === '会话' ? 'page' : null);
      expect(applications.getAttribute('aria-current')).toBe(current === '应用' ? 'page' : null);
      expect(account.getAttribute('aria-current')).toBe(current === '我的' ? 'page' : null);
      // The active group carries the shared exact-text-width underline mark.
      for (const tab of [sessions, applications, account]) {
        const label = tab.querySelector('.workspace-underline-label');
        expect(label?.getAttribute('data-active')).toBe(
          tab.getAttribute('aria-current') === 'page' ? 'true' : null
        );
      }
    }
  });

  it('keeps the third group named 我的 for guests; login stays inside the sheet', async () => {
    state.signedIn = false;
    const bar = setupAt('/');
    // The navigation label never claims an account and never demands login.
    expect(within(bar).getByRole('button', { name: '个人中心' }).textContent).toContain('我的');
    fireEvent.click(within(bar).getByRole('button', { name: '个人中心' }));
    const sheet = await screen.findByRole('dialog', { name: '个人中心' });
    fireEvent.click(within(sheet).getByRole('button', { name: '登录 KeeCo' }));
    expect(state.requestLogin).toHaveBeenCalledWith('manual');
  });

  it('hides the bar while the soft keyboard occupies the viewport', () => {
    state.keyboardOpen = true;
    const bar = setupAt('/');
    // The hidden attribute removes the bar from the accessibility tree (the
    // helper above already queries with hidden: true to inspect it).
    expect(bar.hasAttribute('hidden')).toBe(true);
  });
});

describe('应用 sheet over the single application catalog', () => {
  it('lists catalog applications with search and without the other tabs’ entries', async () => {
    const bar = setupAt('/');
    fireEvent.click(within(bar).getByRole('button', { name: '全部应用' }));
    const sheet = await screen.findByRole('dialog', { name: '全部应用' });
    expect(within(sheet).getByRole('link', { name: /^文件与资料/ })).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: /^知识库/ })).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: /^应用商店/ })).toBeTruthy();
    // 会话 and 设置 belong to the other two tabs; the sheet is no second catalog.
    expect(within(sheet).queryByRole('link', { name: /^会话$/ })).toBeNull();
    expect(within(sheet).queryByRole('link', { name: /^系统设置/ })).toBeNull();
    fireEvent.change(within(sheet).getByRole('searchbox', { name: '搜索应用' }), {
      target: { value: '知识' }
    });
    expect(within(sheet).queryByRole('link', { name: /^文件与资料/ })).toBeNull();
    expect(within(sheet).getByRole('link', { name: /^知识库/ })).toBeTruthy();
    fireEvent.change(within(sheet).getByRole('searchbox', { name: '搜索应用' }), {
      target: { value: '不存在的应用' }
    });
    expect(within(sheet).getByText('没有匹配的应用')).toBeTruthy();
  });

  it('selects through the host activation authority so retained surfaces come back', async () => {
    const bar = setupAt('/');
    fireEvent.click(within(bar).getByRole('button', { name: '全部应用' }));
    const sheet = await screen.findByRole('dialog', { name: '全部应用' });
    fireEvent.click(within(sheet).getByRole('link', { name: /^文件与资料/ }));
    // The SAME activateApplication the desktop rail uses receives the
    // application id and its catalog href as the fallback — the retained
    // document/detail route and its state are restored by the host.
    expect(state.activate).toHaveBeenCalledWith('files', '/files');
    expect(
      within(bar).getByRole('button', { name: '全部应用' }).getAttribute('aria-expanded')
    ).toBe('false');
  });
});

describe('会话 tab defers to the shared session authority', () => {
  it('toggles the existing history panel when the session surface is active', () => {
    const bar = setupAt('/session/one');
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    expect(state.toggleHistory).toHaveBeenCalledTimes(1);
    expect(state.activate).not.toHaveBeenCalled();
  });

  it('restores the retained session surface from another application', () => {
    const bar = setupAt('/files');
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    expect(state.activate).toHaveBeenCalledWith('session', '/');
    expect(state.toggleHistory).not.toHaveBeenCalled();
  });

  it('permits the retained-session switch when no shared layout guard exists', () => {
    state.layoutPresent = false;
    const bar = setupAt('/files');
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    expect(state.activate).toHaveBeenCalledWith('session', '/');
  });

  it('honors a refused draft guard before leaving an application for the session', () => {
    state.beforeNavigateAllows = false;
    const bar = setupAt('/files');
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    expect(state.activate).not.toHaveBeenCalled();
    // Refusal stops ALL navigation: the link's bare home href must not run
    // either, or the draft context would be silently dropped.
    expect(screen.getByLabelText('当前地址').textContent).toBe('/files');
  });
});

describe('我的 sheet reuses account and settings entries', () => {
  it('activates account pages through their authoritative application ids', async () => {
    const bar = setupAt('/');
    fireEvent.click(within(bar).getByRole('button', { name: '个人中心' }));
    const sheet = await screen.findByRole('dialog', { name: '个人中心' });
    fireEvent.click(within(sheet).getByRole('link', { name: /^系统设置/ }));
    expect(state.activate).toHaveBeenCalledWith('settings', '/settings');
    fireEvent.click(within(bar).getByRole('button', { name: '个人中心' }));
    const sheetAgain = await screen.findByRole('dialog', { name: '个人中心' });
    fireEvent.click(within(sheetAgain).getByRole('link', { name: /^个人中心/ }));
    // The personal center is a management application, not the catalog alias.
    expect(state.activate).toHaveBeenCalledWith('personal.center', '/profile');
  });

  it('groups the same account entries by responsibility without adding entries', async () => {
    const bar = setupAt('/');
    fireEvent.click(within(bar).getByRole('button', { name: '个人中心' }));
    const sheet = await screen.findByRole('dialog', { name: '个人中心' });
    // Exactly the two responsibility groups, over the same three entries.
    const groups = within(sheet).getAllByRole('heading');
    expect(groups.map((group) => group.textContent)).toEqual(['账号', '设置与授权']);
    const accountGroup = groups[0]!.closest('.workspace-mobile-sheet-group') as HTMLElement;
    const settingsGroup = groups[1]!.closest('.workspace-mobile-sheet-group') as HTMLElement;
    expect(within(accountGroup).getAllByRole('link')).toHaveLength(1);
    expect(within(accountGroup).getByRole('link', { name: /^个人中心/ })).toBeTruthy();
    expect(within(settingsGroup).getAllByRole('link')).toHaveLength(2);
    expect(within(settingsGroup).getByRole('link', { name: /^系统设置/ })).toBeTruthy();
    expect(within(settingsGroup).getByRole('link', { name: /^能力与授权/ })).toBeTruthy();
    // No group presents an entry the catalog does not actually provide.
    expect(within(sheet).getAllByRole('link')).toHaveLength(3);
    // The sheet body keeps its stable id for host/iOS compatibility.
    expect(sheet.querySelector('#workspace-mobile-account-sheet')).toBeTruthy();
  });

  it('hardware back closes an open sheet through its own owner and reports consumed', async () => {
    installBackCarrier();
    render(<NativeBackFixture />);
    fireEvent.click(screen.getByRole('button', { name: '个人中心' }));
    await screen.findByRole('dialog', { name: '个人中心' });
    await act(async () => {
      pushHardwareBack('nbk-0123456789abcdef');
    });
    // The sheet closed through its own setter (no second authority), so the
    // tab is collapsed again and the typed reply reported consumed: true.
    expect(screen.getByRole('button', { name: '个人中心' }).getAttribute('aria-expanded')).toBe(
      'false'
    );
    await vi.waitFor(() => expect(backHarness.calls).toHaveLength(1));
    expect(backHarness.calls[0]?.payload).toEqual({
      requestId: 'nbk-0123456789abcdef',
      consumed: true
    });
    // With nothing open the next DISTINCT press (fresh token) is not claimed:
    // the platform default back (exit) stays the native side's to run.
    await act(async () => {
      pushHardwareBack('nbk-fedcba9876543210');
    });
    await vi.waitFor(() => expect(backHarness.calls).toHaveLength(2));
    expect(backHarness.calls[1]?.payload?.consumed).toBe(false);
  });
});

it('updates mobile navigation and search in place when language changes', async () => {
  const i18n = setupI18n();
  await act(async () => {
    await i18n.changeLanguage('zh-CN');
  });
  setupAt('/');
  fireEvent.click(screen.getByRole('button', { name: '全部应用' }));
  const input = screen.getByRole('searchbox', { name: '搜索应用' });
  fireEvent.change(input, { target: { value: 'model' } });
  await act(async () => {
    await i18n.changeLanguage('en-US');
  });
  expect(screen.getByRole('searchbox', { name: 'Search apps' })).toBe(input);
  expect((input as HTMLInputElement).value).toBe('model');
  expect(screen.getByText('Me')).toBeTruthy();
  await act(async () => {
    await i18n.changeLanguage('zh-CN');
  });
});
