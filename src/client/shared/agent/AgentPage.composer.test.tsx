import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentPage from './AgentPage';

const hooksMock = vi.hoisted(() => ({
  useAgentConversations: vi.fn(),
  useAgentConversation: vi.fn(),
  useAgentRuntimeConfig: vi.fn(),
  useCreateAgentConversation: vi.fn(),
  useCreateAgentMessage: vi.fn(),
  useUpdateAgentConversation: vi.fn(),
  useDeleteAgentConversation: vi.fn(),
  useSelfModels: vi.fn(),
  useAgentCatalog: vi.fn()
}));

vi.mock('../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks')>();
  return {
    ...actual,
    useAgentConversations: hooksMock.useAgentConversations,
    useAgentConversation: hooksMock.useAgentConversation,
    useAgentRuntimeConfig: hooksMock.useAgentRuntimeConfig,
    useCreateAgentConversation: hooksMock.useCreateAgentConversation,
    useCreateAgentMessage: hooksMock.useCreateAgentMessage,
    useUpdateAgentConversation: hooksMock.useUpdateAgentConversation,
    useDeleteAgentConversation: hooksMock.useDeleteAgentConversation,
    useSelfModels: hooksMock.useSelfModels,
    useAgentCatalog: hooksMock.useAgentCatalog
  };
});

vi.mock('../auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth')>();
  return {
    ...actual,
    useCurrentUser: () => null
  };
});

function renderComposerPage() {
  return render(
    <MemoryRouter>
      <AntdApp>
        <AgentPage
          studioPreview={{
            agentId: 'agent-studio',
            agentName: '工作区助手',
            systemPrompt: '你是工作区助手',
            embedded: true
          }}
        />
      </AntdApp>
    </MemoryRouter>
  );
}

async function openToolMenu() {
  fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
  await waitFor(() => {
    expect(screen.getByText('附件')).toBeTruthy();
  });
}

describe('AgentPage composer capability boundary', () => {
  beforeEach(() => {
    // jsdom has no smooth-scroll implementation; AgentPage scrolls the thread
    // on mount and on new turns.
    Element.prototype.scrollTo = vi.fn();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    hooksMock.useAgentConversations.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    hooksMock.useAgentConversation.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    hooksMock.useAgentRuntimeConfig.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    hooksMock.useCreateAgentConversation.mockReturnValue({ mutateAsync: vi.fn() });
    hooksMock.useCreateAgentMessage.mockReturnValue({ mutateAsync: vi.fn() });
    hooksMock.useUpdateAgentConversation.mockReturnValue({ mutateAsync: vi.fn() });
    hooksMock.useDeleteAgentConversation.mockReturnValue({ mutateAsync: vi.fn() });
    hooksMock.useSelfModels.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    hooksMock.useAgentCatalog.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses AgentInputComposer without per-turn plugin and skill selectors', async () => {
    renderComposerPage();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    expect(input.closest('.agent-input-composer')).toBeTruthy();
    await openToolMenu();

    expect(screen.queryByText('插件')).toBeNull();
    expect(screen.queryByRole('group', { name: '可选技能' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '技能' })).toBeTruthy();
  });

  it('lists switchable tenant agents inline on the employee runtime surface', async () => {
    hooksMock.useAgentCatalog.mockReturnValue({
      data: [
        {
          id: 'agent-1',
          name: '报告智能体',
          subtitle: '整理进展形成报告',
          status: 'enabled'
        },
        {
          id: 'agent-2',
          name: '会议智能体',
          subtitle: '转写并整理纪要',
          status: 'enabled'
        }
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const locations: string[] = [];
    function LocationProbe() {
      const location = useLocation();
      locations.push(`${location.pathname}${location.search}`);
      return null;
    }

    render(
      <MemoryRouter initialEntries={['/agent?id=agent-1']}>
        <AntdApp>
          <AgentPage
            runtimeExecution={{
              modelId: 'agent:agent-1',
              modelName: '智能体已配置',
              execute: vi.fn()
            }}
          />
          <LocationProbe />
        </AntdApp>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: '智能体' }));
    const agentGroup = await screen.findByRole('listbox', { name: '智能体' });

    const activeCard = screen.getByRole('option', { name: /报告智能体/ });
    expect(activeCard.getAttribute('aria-selected')).toBe('true');
    expect(agentGroup.textContent).toContain('会议智能体');

    fireEvent.click(screen.getByRole('option', { name: /会议智能体/ }));
    await waitFor(() => expect(locations.at(-1)).toBe('/agent?id=agent-2'));
  });
});
