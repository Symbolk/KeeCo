import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSearch } from './AppSearch';

const authMock = vi.hoisted(() => ({
  status: 'authenticated',
  requestLogin: vi.fn()
}));

const sharedMock = vi.hoisted(() => ({
  useSessions: vi.fn(),
  useAgentCatalog: vi.fn(),
  useSelfSkills: vi.fn(),
  useStorePlugins: vi.fn()
}));

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: authMock.status,
      user: authMock.status === 'authenticated' ? { name: 'Tester' } : null
    })
  };
});
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return {
    ...actual,
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: authMock.requestLogin,
      closeLogin: vi.fn()
    })
  };
});

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: string[] }) =>
    options.queryKey[0] === 'search-plugin-catalog'
      ? sharedMock.useStorePlugins(options)
      : sharedMock.useSessions(options)
}));
vi.mock('../session/sessionApi', () => ({ listSessions: vi.fn() }));

vi.mock('@keeco/shared/hooks', () => ({
  useAgentCatalog: (...args: unknown[]) => sharedMock.useAgentCatalog(...args),
  useSelfSkills: (...args: unknown[]) => sharedMock.useSelfSkills(...args),
  useStorePlugins: (...args: unknown[]) => sharedMock.useStorePlugins(...args)
}));
vi.mock('@keeco/plugins/builtin/agents/client/hooks/catalog', () => ({
  useAgentCatalog: (...args: unknown[]) => sharedMock.useAgentCatalog(...args),
  useSelfSkills: (...args: unknown[]) => sharedMock.useSelfSkills(...args),
  useStorePlugins: (...args: unknown[]) => sharedMock.useStorePlugins(...args)
}));
vi.mock('@keeco/plugins/builtin/skills/client/hooks/skills', () => ({
  useAgentCatalog: (...args: unknown[]) => sharedMock.useAgentCatalog(...args),
  useSelfSkills: (...args: unknown[]) => sharedMock.useSelfSkills(...args),
  useStorePlugins: (...args: unknown[]) => sharedMock.useStorePlugins(...args)
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{location.pathname + location.search}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function renderSearch(open = true) {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <AntdApp>
      <MemoryRouter initialEntries={['/']}>
        <AppSearch open={open} onOpen={onOpen} onClose={onClose} />
        <Routes>
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </AntdApp>
  );
  return { ...view, onOpen, onClose };
}

describe('AppSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.status = 'authenticated';
    authMock.requestLogin.mockReset();
    sharedMock.useSessions.mockReturnValue({
      data: {
        sessions: [
          {
            id: 'session-1',
            title: 'UUID格式及校验',
            goal: { title: 'UUID格式及校验' }
          }
        ]
      },
      isLoading: false
    });
    sharedMock.useAgentCatalog.mockReturnValue({
      data: [
        { id: 'agent-1', name: '周报助手', subtitle: '整理本周进展', description: '' },
        { id: 'agent-2', name: '会议助理', subtitle: '', description: '整理纪要' }
      ],
      isLoading: false
    });
    sharedMock.useSelfSkills.mockReturnValue({
      data: [{ id: 'skill-1', name: '周报摘要技能', description: '生成周报', key: 'ops.weekly' }],
      isLoading: false
    });
    sharedMock.useStorePlugins.mockReturnValue({
      data: [
        {
          packageId: 'id-1',
          packageKey: 'plugin-1',
          components: [],
          name: '飞书周报插件',
          summary: '同步到飞书',
          publisher: 'KeeCo'
        }
      ],
      isLoading: false
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows recent collaborations before a keyword is entered', () => {
    renderSearch();

    expect(screen.getByLabelText('搜索会话、智能体、技能或插件')).toBeTruthy();
    expect(screen.getByText('最近会话')).toBeTruthy();
    expect(screen.getByRole('button', { name: /UUID格式及校验/ })).toBeTruthy();
    expect(screen.queryByText('智能体')).toBeNull();
  });

  it('opens the canonical Session result', async () => {
    renderSearch();
    fireEvent.click(screen.getByRole('button', { name: /UUID格式及校验/ }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/session/session-1')
    );
  });

  it('groups matching collaborations and marketplace items, then navigates', async () => {
    const { onClose } = renderSearch();

    fireEvent.change(screen.getByLabelText('搜索会话、智能体、技能或插件'), {
      target: { value: '周报' }
    });

    expect(await screen.findByText('智能体')).toBeTruthy();
    expect(screen.getByText('技能')).toBeTruthy();
    expect(screen.getByText('插件')).toBeTruthy();
    expect(screen.getByRole('button', { name: /周报助手/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /周报摘要技能/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /飞书周报插件/ })).toBeTruthy();
    expect(screen.queryByText('会议助理')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /周报助手/ }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
    expect(screen.getByTestId('location-state').textContent).toContain('mentionAgent');
    expect(screen.getByTestId('location-state').textContent).toContain('周报助手');
  });

  it('does not query marketplace data and asks the guest to sign in', () => {
    authMock.status = 'unauthenticated';
    renderSearch();

    fireEvent.change(screen.getByLabelText('搜索会话、智能体、技能或插件'), {
      target: { value: '周报' }
    });

    expect(screen.getByText('登录后搜索会话与能力')).toBeTruthy();
    expect(screen.queryByText('周报助手')).toBeNull();
    expect(sharedMock.useSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ queryKey: ['sessions', 'app-search'], enabled: false })
    );
    expect(sharedMock.useSessions.mock.calls.every(([options]) => options.enabled === false)).toBe(
      true
    );
    expect(sharedMock.useAgentCatalog).toHaveBeenCalledWith('周报', { enabled: false });
  });

  it('opens a plugin result in its detail page', async () => {
    renderSearch();
    fireEvent.change(screen.getByLabelText('搜索会话、智能体、技能或插件'), {
      target: { value: '飞书周报' }
    });

    fireEvent.click(await screen.findByRole('button', { name: /飞书周报插件/ }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/market/plugins?plugin=plugin-1')
    );
  });

  it('opens from the command-or-control K shortcut', () => {
    const { onOpen } = renderSearch(false);

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onOpen).toHaveBeenCalled();
  });
});
