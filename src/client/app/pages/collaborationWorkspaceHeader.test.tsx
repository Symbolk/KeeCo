import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collaborationAvatarTone } from './collaborationAvatarTone';
import { CollaborationWorkspaceHeader } from './collaborationWorkspaceHeader';

function renderHeader({
  avatarSeed,
  pendingApproval,
  workspace = 'messages',
  mattersCount = 0,
  artifactsCount = 0,
  onWorkspaceChange = vi.fn(),
  onToggleCollaborators = vi.fn(),
  onToggleCitations = vi.fn(),
  onToggleUsage = vi.fn(),
  onToggleOverview = vi.fn(),
  onCopy = vi.fn(),
  onOpenSettings = vi.fn()
}: {
  avatarSeed?: string;
  pendingApproval?: { title: string; onOpen: () => void };
  workspace?: 'messages' | 'matters' | 'plugins' | 'artifacts' | 'memory';
  mattersCount?: number;
  artifactsCount?: number;
  onWorkspaceChange?: (view: string) => void;
  onToggleCollaborators?: () => void;
  onToggleCitations?: () => void;
  onToggleUsage?: () => void;
  onToggleOverview?: () => void;
  onCopy?: () => void;
  onOpenSettings?: () => void;
} = {}) {
  render(
    <CollaborationWorkspaceHeader
      title="你好"
      avatarSeed={avatarSeed}
      pendingApproval={pendingApproval}
      collaboratorCount={4}
      collaboratorsOpen={false}
      citationsOpen={false}
      workspace={workspace}
      usageOpen={false}
      mattersCount={mattersCount}
      artifactsCount={artifactsCount}
      citationsCount={0}
      memoriesCount={0}
      searchItems={[]}
      onToggleCollaborators={onToggleCollaborators}
      onToggleCitations={onToggleCitations}
      onWorkspaceChange={onWorkspaceChange}
      onToggleUsage={onToggleUsage}
      onSearchSelect={vi.fn()}
      onCopy={onCopy}
      onOpenSettings={onOpenSettings}
      onToggleOverview={onToggleOverview}
    />
  );
  return screen.getByRole('banner', { name: '会话页眉' });
}

function openMoreMenu(header: HTMLElement) {
  fireEvent.click(within(header).getByRole('button', { name: '更多' }));
  return screen.getByRole('menu');
}

afterEach(() => {
  cleanup();
});

describe('CollaborationWorkspaceHeader', () => {
  it('switches between chat and trajectory without changing workspace ownership', () => {
    const onWorkspaceChange = vi.fn();
    const onConversationModeChange = vi.fn();
    render(
      <CollaborationWorkspaceHeader
        title="协作"
        collaboratorCount={1}
        collaboratorsOpen={false}
        citationsOpen={false}
        workspace="messages"
        conversationMode="trajectory"
        usageOpen={false}
        artifactsCount={0}
        citationsCount={0}
        memoriesCount={0}
        searchItems={[]}
        onToggleCollaborators={vi.fn()}
        onToggleCitations={vi.fn()}
        onWorkspaceChange={onWorkspaceChange}
        onConversationModeChange={onConversationModeChange}
        onToggleUsage={vi.fn()}
        onSearchSelect={vi.fn()}
        onCopy={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    const tabs = screen.getByRole('navigation', { name: '会话视图' });
    expect(within(tabs).getByRole('button', { name: '过程' }).getAttribute('aria-current')).toBe(
      'page'
    );
    fireEvent.click(within(tabs).getByRole('button', { name: '聊天' }));
    expect(onWorkspaceChange).toHaveBeenCalledWith('messages');
    expect(onConversationModeChange).toHaveBeenCalledWith('chat');
  });
  it('keeps an actionable authorization reminder outside the composer', () => {
    const onOpen = vi.fn();
    const header = renderHeader({ pendingApproval: { title: '授权创建 DOCX？', onOpen } });
    const notice = within(header).getByRole('status');
    fireEvent.click(
      within(notice).getByRole('button', { name: '查看待授权操作：授权创建 DOCX？' })
    );
    expect(onOpen).toHaveBeenCalledOnce();
  });
  it('paints the group avatar with the generated collaboration tone', () => {
    const tone = collaborationAvatarTone('collaboration-hello');
    const header = renderHeader({ avatarSeed: 'collaboration-hello' });
    const avatar = header.querySelector<HTMLElement>('.agent-home-collaboration-header-avatar');

    expect(avatar).toBeTruthy();
    expect(avatar?.classList.contains('collaboration-avatar')).toBe(true);
    expect(avatar?.querySelector('.lucide-users-round')).toBeTruthy();
    expect(avatar?.style.getPropertyValue('--collaboration-avatar-color')).toBe(tone.color);
    expect(avatar?.style.getPropertyValue('--collaboration-avatar-background')).toBe(
      tone.background
    );
  });

  it('keeps chat, matters, and artifacts as the only primary workspace tabs', () => {
    const header = renderHeader({ mattersCount: 3, artifactsCount: 5 });
    const tabs = within(header).getByRole('navigation', { name: '会话视图' });

    expect(
      within(tabs)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual(['聊天', '事项', '成果']);
    expect(within(tabs).getByRole('button', { name: '事项' }).textContent).toContain('3');
    expect(within(tabs).getByRole('button', { name: '成果' }).textContent).toContain('5');
    expect(within(tabs).queryByRole('button', { name: '会话成员' })).toBeNull();
    expect(within(tabs).queryByRole('button', { name: '插件' })).toBeNull();
    expect(within(tabs).queryByRole('button', { name: '资料' })).toBeNull();
    expect(within(tabs).queryByRole('button', { name: '记忆' })).toBeNull();
    expect(within(tabs).queryByRole('button', { name: '用量' })).toBeNull();
  });

  it('switches to the cases workspace without changing the collaboration overlays', () => {
    const onWorkspaceChange = vi.fn();
    const onToggleCollaborators = vi.fn();
    const header = renderHeader({ onWorkspaceChange, onToggleCollaborators });

    fireEvent.click(within(header).getByRole('button', { name: '事项' }));

    expect(onWorkspaceChange).toHaveBeenCalledWith('matters');
    expect(onToggleCollaborators).not.toHaveBeenCalled();
  });

  it('opens members from the member count and keeps secondary views in the more menu', () => {
    const onWorkspaceChange = vi.fn();
    const onToggleCollaborators = vi.fn();
    const onToggleCitations = vi.fn();
    const onToggleUsage = vi.fn();
    const onToggleOverview = vi.fn();
    const onOpenSettings = vi.fn();
    const header = renderHeader({
      onWorkspaceChange,
      onToggleCollaborators,
      onToggleCitations,
      onToggleUsage,
      onToggleOverview,
      onOpenSettings
    });

    fireEvent.click(within(header).getByRole('button', { name: '会话成员' }));
    expect(onToggleCollaborators).toHaveBeenCalledTimes(1);

    const menu = openMoreMenu(header);
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['会话成员', '资料', '记忆', '运行记录', '用量与成本', '会话设置', '复制']);

    expect(within(menu).queryByRole('menuitem', { name: '能力' })).toBeNull();

    fireEvent.click(within(menu).getByRole('menuitem', { name: '资料' }));
    fireEvent.click(within(header).getByRole('button', { name: '更多' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '用量与成本' }));
    fireEvent.click(within(header).getByRole('button', { name: '更多' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '运行记录' }));
    fireEvent.click(within(header).getByRole('button', { name: '更多' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '会话设置' }));

    expect(onWorkspaceChange).toHaveBeenCalledWith('materials');
    expect(onToggleCitations).not.toHaveBeenCalled();
    expect(onToggleUsage).toHaveBeenCalledTimes(1);
    expect(onToggleOverview).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('does not treat members, citations, or usage as workspace pages', () => {
    const header = renderHeader({ workspace: 'messages' });
    const tabs = within(header).getByRole('navigation', { name: '会话视图' });

    expect(within(tabs).getByRole('button', { name: '聊天' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(
      within(header).getByRole('button', { name: '会话成员' }).getAttribute('aria-current')
    ).toBeNull();
  });

  it('places search, member count, and more as the header actions', () => {
    const onCopy = vi.fn();
    const header = renderHeader({ onCopy });
    const actions = within(header)
      .getAllByRole('button')
      .filter((button) =>
        ['搜索', '会话成员', '更多'].includes(button.getAttribute('aria-label') ?? '')
      )
      .map((button) => button.getAttribute('aria-label'));

    expect(actions).toEqual(['搜索', '会话成员', '更多']);
    fireEvent.click(within(header).getByRole('button', { name: '更多' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '复制' }));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it('groups local search hits by section and keeps a single search card', () => {
    const onSearchSelect = vi.fn();
    render(
      <CollaborationWorkspaceHeader
        title="你好"
        collaboratorCount={2}
        collaboratorsOpen={false}
        citationsOpen={false}
        workspace="messages"
        usageOpen={false}
        artifactsCount={1}
        citationsCount={0}
        memoriesCount={1}
        searchItems={[
          { kind: 'userMessage', id: 'run-1', title: '今天星期几' },
          {
            kind: 'agentMessage',
            id: 'assistant-1',
            title: '今天是星期五',
            description: 'KeeCo'
          },
          { kind: 'collaborator', id: 'human:1', title: '周鹏', description: '所有者' },
          { kind: 'artifact', id: 'file-1', title: '休假余额.xlsx', description: '生成文件' },
          { kind: 'memory', id: 'mem-1', title: '飞书日历还有 3 天假期', description: '已召回' }
        ]}
        onToggleCollaborators={vi.fn()}
        onToggleCitations={vi.fn()}
        onWorkspaceChange={vi.fn()}
        onToggleUsage={vi.fn()}
        onSearchSelect={onSearchSelect}
        onCopy={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    const header = screen.getByRole('banner', { name: '会话页眉' });
    const panel = screen.getByRole('search', { name: '搜索当前会话' });

    expect(panel.className).toContain('agent-home-collaboration-search');
    expect(panel.querySelector('.agent-home-collaboration-search')).toBeNull();
    expect(document.querySelector('.agent-home-collaboration-search-popover')).toBeTruthy();
    expect(within(header).getByRole('button', { name: '搜索' })).toBeTruthy();
    expect(within(header).queryByRole('textbox', { name: '搜索关键词' })).toBeNull();
    expect(within(panel).getByRole('textbox', { name: '搜索关键词' })).toBeTruthy();
    expect(within(panel).getByPlaceholderText('搜索当前会话…')).toBeTruthy();
    expect(
      within(panel)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent)
    ).toEqual(['用户消息', '智能体消息', '参与者', '产物', '记忆']);
    expect(within(panel).getByRole('button', { name: /今天是星期五/ }).textContent).toContain(
      'KeeCo'
    );
    expect(
      within(panel)
        .getByRole('button', { name: /今天是星期五/ })
        .querySelector('svg')
    ).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: /周鹏/ }));
    expect(onSearchSelect).toHaveBeenCalledWith({
      kind: 'collaborator',
      id: 'human:1',
      title: '周鹏',
      description: '所有者'
    });
  });
});
