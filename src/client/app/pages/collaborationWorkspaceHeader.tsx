import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Dropdown, Popover } from '@keeco/components/basic';
import {
  ArrowUpRight,
  Bot,
  Brain,
  Copy,
  Download,
  FolderOpen,
  Gauge,
  History,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Search,
  Settings,
  Share2,
  ShieldAlert,
  Users
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CollaborationAvatar } from './collaborationAvatar';
import { CollaborationSignature } from './CollaborationHomeCompanion';
import { CollaborationTitle } from './CollaborationTitle';
import {
  collaborationSearchPreview,
  groupCollaborationWorkspaceSearchItems,
  selectCollaborationWorkspaceSearchItems,
  type CollaborationWorkspaceSearchItem
} from './collaborationWorkspaceSearch';

export type CollaborationWorkspaceView =
  'messages' | 'matters' | 'plugins' | 'artifacts' | 'memory' | 'materials' | 'members';

export type CollaborationHeaderOverlay = 'overview' | 'citations' | 'usage' | 'share' | 'reference';

export function CollaborationWorkspaceHeader({
  title,
  avatarSeed,
  pendingApproval,
  collaboratorCount,
  collaboratorsOpen,
  citationsOpen,
  workspace,
  conversationMode = 'chat',
  onConversationModeChange,
  usageOpen,
  mattersCount = 0,
  artifactsCount,
  searchItems,
  onToggleCollaborators,
  onWorkspaceChange,
  onToggleUsage,
  onSearchSelect,
  onCopy,
  onOpenSettings,
  overviewOpen = false,
  onToggleOverview,
  onShare,
  onRename,
  onExport
}: {
  title: string;
  avatarSeed?: string | null;
  pendingApproval?: { title: string; onOpen: () => void };
  collaboratorCount: number;
  collaboratorsOpen: boolean;
  citationsOpen: boolean;
  workspace: CollaborationWorkspaceView;
  conversationMode?: 'chat' | 'trajectory';
  onConversationModeChange?: (mode: 'chat' | 'trajectory') => void;
  usageOpen: boolean;
  mattersCount?: number;
  artifactsCount: number;
  citationsCount: number;
  memoriesCount: number;
  searchItems: CollaborationWorkspaceSearchItem[];
  onToggleCollaborators: () => void;
  onToggleCitations: () => void;
  onWorkspaceChange: (view: CollaborationWorkspaceView) => void;
  onToggleUsage: () => void;
  onSearchSelect: (item: CollaborationWorkspaceSearchItem) => void;
  onCopy: () => void;
  onOpenSettings: () => void;
  overviewOpen?: boolean;
  onToggleOverview?: () => void;
  onShare?: () => void;
  onRename?: () => void;
  onExport?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const sections = useMemo(
    () =>
      groupCollaborationWorkspaceSearchItems(
        selectCollaborationWorkspaceSearchItems(searchItems, searchQuery)
      ),
    [searchItems, searchQuery]
  );
  const selectedMenuKeys = [
    collaboratorsOpen ? 'members' : null,
    citationsOpen || workspace === 'materials' ? 'citations' : null,
    workspace === 'memory' ? 'memory' : null,
    overviewOpen ? 'runs' : null,
    usageOpen ? 'usage' : null
  ].filter((key): key is string => Boolean(key));

  return (
    <header className="agent-home-collaboration-header" aria-label={interfaceCopy('会话页眉')}>
      <div className="agent-home-collaboration-header-top">
        <div className="agent-home-collaboration-header-identity">
          <CollaborationAvatar
            seed={avatarSeed}
            size={28}
            className="agent-home-collaboration-header-avatar"
          />
          <div className="agent-home-collaboration-header-title-row">
            <strong title={title}>
              <CollaborationTitle key={avatarSeed} title={title} />
            </strong>
          </div>
        </div>
        <div className="agent-home-collaboration-header-end">
          {pendingApproval ? (
            <span className="collaboration-approval-notice" role="status" aria-live="polite">
              <ControlButton
                htmlType="button"
                onClick={pendingApproval.onOpen}
                aria-label={interfaceCopy('查看待授权操作：') + pendingApproval.title}
                title={pendingApproval.title}
              >
                <ShieldAlert size={15} aria-hidden />
                {interfaceCopy('待授权')}
              </ControlButton>
            </span>
          ) : null}
          <Popover
            trigger="click"
            placement="bottomRight"
            arrow={false}
            open={searchOpen}
            onOpenChange={(open) => {
              setSearchOpen(open);
              if (!open) setSearchQuery('');
            }}
            getPopupContainer={() => document.body}
            classNames={{ root: 'agent-home-collaboration-search-popover' }}
            content={
              <div
                className="agent-home-collaboration-search"
                role="search"
                aria-label={interfaceCopy('搜索当前会话')}
              >
                <div className="agent-home-collaboration-search-bar">
                  <UnifiedSearchInput
                    allowClear
                    autoFocus

                    placeholder={interfaceCopy('搜索当前会话…')}
                    aria-label={interfaceCopy('搜索关键词')}
                    value={searchQuery}
                    onChange={(value) => setSearchQuery(value)}
                  />
                </div>
                {sections.length ? (
                  <div className="agent-home-collaboration-search-results">
                    {sections.map((section) => (
                      <section
                        key={section.kind}
                        className="agent-home-collaboration-search-section"
                        aria-label={section.label}
                      >
                        <h2>{section.label}</h2>
                        <ul>
                          {section.items.map((item) => {
                            const ItemIcon = collaborationSearchItemIcon(item.kind);
                            return (
                              <li key={`${item.kind}:${item.id}`}>
                                <ControlButton
                                  htmlType="button"
                                  onClick={() => {
                                    onSearchSelect(item);
                                    setSearchOpen(false);
                                    setSearchQuery('');
                                  }}
                                >
                                  <ItemIcon size={15} aria-hidden />
                                  <span>
                                    <strong>{collaborationSearchPreview(item.title)}</strong>
                                    <small>{item.description || section.label}</small>
                                  </span>
                                  <ArrowUpRight size={13} aria-hidden />
                                </ControlButton>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))}
                  </div>
                ) : (
                  <p>
                    {searchQuery.trim()
                      ? interfaceCopy('当前会话中没有匹配的内容')
                      : interfaceCopy('当前会话中还没有可搜索的内容')}
                  </p>
                )}
              </div>
            }
          >
            <ControlButton
              htmlType="button"
              className={`agent-home-collaboration-header-icon${searchOpen ? ' is-active' : ''}`}
              aria-label={interfaceCopy('搜索')}
              aria-expanded={searchOpen}
            >
              <Search size={16} aria-hidden />
            </ControlButton>
          </Popover>
          <ControlButton
            htmlType="button"
            className={`agent-home-collaboration-header-members${
              collaboratorsOpen ? ' is-active' : ''
            }`}
            aria-label={interfaceCopy('会话成员')}
            aria-pressed={collaboratorsOpen}
            onClick={onToggleCollaborators}
          >
            <CollaborationAvatar seed={avatarSeed} size={20} />
            <span aria-hidden>{collaboratorCount}</span>
          </ControlButton>
          <Dropdown
            trigger={['click']}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            menu={{
              className: 'agent-home-collaboration-header-menu',
              selectedKeys: selectedMenuKeys,
              items: [
                {
                  key: 'members',
                  icon: <Users size={14} aria-hidden />,
                  label: interfaceCopy('会话成员')
                },
                {
                  key: 'citations',
                  icon: <FolderOpen size={14} aria-hidden />,
                  label: interfaceCopy('资料')
                },
                {
                  key: 'memory',
                  icon: <Brain size={14} aria-hidden />,
                  label: interfaceCopy('记忆')
                },
                { type: 'divider' },
                ...(onToggleOverview
                  ? [
                      {
                        key: 'runs',
                        icon: <History size={14} aria-hidden />,
                        label: interfaceCopy('运行记录')
                      }
                    ]
                  : []),
                {
                  key: 'usage',
                  icon: <Gauge size={14} aria-hidden />,
                  label: interfaceCopy('用量与成本')
                },
                {
                  key: 'settings',
                  icon: <Settings size={14} aria-hidden />,
                  label: interfaceCopy('会话设置')
                },
                // 复制 is a required action, so this separator always has a
                // following item and never needs a guard.
                { type: 'divider' as const },
                ...(onShare
                  ? [
                      {
                        key: 'share',
                        icon: <Share2 size={14} aria-hidden />,
                        label: interfaceCopy('分享会话')
                      }
                    ]
                  : []),
                { key: 'copy', icon: <Copy size={14} aria-hidden />, label: interfaceCopy('复制') },
                ...(onRename
                  ? [
                      {
                        key: 'rename',
                        icon: <Pencil size={14} aria-hidden />,
                        label: interfaceCopy('重命名')
                      }
                    ]
                  : []),
                ...(onExport
                  ? [
                      {
                        key: 'export',
                        icon: <Download size={14} aria-hidden />,
                        label: interfaceCopy('导出会话记录')
                      }
                    ]
                  : [])
              ],
              onClick: ({ key }) => {
                setMenuOpen(false);
                if (key === 'members') onToggleCollaborators();
                if (key === 'citations') onWorkspaceChange('materials');
                if (key === 'memory') onWorkspaceChange('memory');
                if (key === 'runs') onToggleOverview?.();
                if (key === 'usage') onToggleUsage();
                if (key === 'settings') onOpenSettings();
                if (key === 'share') onShare?.();
                if (key === 'copy') onCopy();
                if (key === 'rename') onRename?.();
                if (key === 'export') onExport?.();
              }
            }}
          >
            <ControlButton
              htmlType="button"
              className="agent-home-collaboration-header-icon"
              aria-label={interfaceCopy('更多')}
            >
              <MoreHorizontal size={16} aria-hidden />
            </ControlButton>
          </Dropdown>
        </div>
      </div>
      <nav
        className="agent-home-collaboration-header-tabs tm-option-switch"
        aria-label={interfaceCopy('会话视图')}
      >
        <WorkspaceTab
          active={workspace === 'messages' && conversationMode === 'chat'}
          label={interfaceCopy('聊天')}
          tone="message"
          onClick={() => {
            onWorkspaceChange('messages');
            onConversationModeChange?.('chat');
          }}
        />
        {onConversationModeChange ? (
          <WorkspaceTab
            active={workspace === 'messages' && conversationMode === 'trajectory'}
            label={interfaceCopy('过程')}
            tone="message"
            onClick={() => {
              onWorkspaceChange('messages');
              onConversationModeChange('trajectory');
            }}
          />
        ) : null}
        <WorkspaceTab
          active={workspace === 'matters'}
          label={interfaceCopy('事项')}
          count={mattersCount}
          tone="matter"
          onClick={() => onWorkspaceChange('matters')}
        />
        <WorkspaceTab
          active={workspace === 'artifacts'}
          label={interfaceCopy('成果')}
          count={artifactsCount}
          tone="artifact"
          onClick={() => onWorkspaceChange('artifacts')}
        />
        {workspace === 'matters' ? null : (
          <CollaborationSignature className="collaboration-header-signature" />
        )}
      </nav>
    </header>
  );
}

const collaborationSearchItemIcons = {
  userMessage: MessageSquare,
  agentMessage: Bot,
  collaborator: Users,
  artifact: FolderOpen,
  memory: Brain
} as const;

function collaborationSearchItemIcon(kind: CollaborationWorkspaceSearchItem['kind']) {
  return collaborationSearchItemIcons[kind];
}

function WorkspaceTab({
  active,
  count,
  label,
  tone,
  onClick
}: {
  active: boolean;
  count?: number;
  label: string;
  tone: 'message' | 'matter' | 'artifact';
  onClick: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <ControlButton
      htmlType="button"
      className={`agent-home-collaboration-header-tab is-${tone}${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span>{label}</span>
      {count ? <small>{count}</small> : null}
    </ControlButton>
  );
}
