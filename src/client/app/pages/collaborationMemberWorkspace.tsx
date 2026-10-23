import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { IconButton } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Dropdown, Empty, Select, Skeleton } from '@keeco/components/basic';
import type { AgentCatalogView, CollaboratorView, MatterView, UserDTO } from '@keeco/shared/api';
import { CatalogBrowseControls, CatalogViewControls, NameAvatar } from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import {
  Bot,
  Handshake,
  MoreHorizontal,
  Plus,
  Puzzle,
  Trash2,
  UserCheck,
  UserRound,
  UserRoundPlus,
  Users,
  Eye
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import { CollaborationMemberDetailDrawer } from './collaborationMemberDetailDrawer';
import {
  buildCollaborationMemberStats,
  canManageCollaborationMembers,
  filterCollaborationMembers,
  resolveCollaborationMemberDisplay,
  visibleCollaborationMembers,
  type CollaborationMemberDisplay,
  type CollaborationMemberFilter,
  type CollaborationMemberRoleView
} from './collaborationMemberModel';
import './collaborationMemberWorkspace.css';
import './collaborationCatalogList.css';

const MEMBER_FILTER_TABS: Array<{ value: CollaborationMemberFilter; label: string }> = [
  {
    value: 'all',
    get label() {
      return interfaceCopy('全部');
    }
  },
  {
    value: 'human',
    get label() {
      return interfaceCopy('人类');
    }
  },
  {
    value: 'agent',
    get label() {
      return interfaceCopy('智能体');
    }
  },
  {
    value: 'ondemand',
    get label() {
      return interfaceCopy('按需能力');
    }
  }
];

const MEMBER_ROLE_OPTIONS: Array<{ value: CollaborationMemberRoleView | 'all'; label: string }> = [
  {
    value: 'all',
    get label() {
      return interfaceCopy('全部角色');
    }
  },
  {
    value: 'owner',
    get label() {
      return interfaceCopy('群主');
    }
  },
  {
    value: 'member',
    get label() {
      return interfaceCopy('成员');
    }
  },
  {
    value: 'longterm',
    get label() {
      return interfaceCopy('长期智能体');
    }
  },
  {
    value: 'ondemand',
    get label() {
      return interfaceCopy('按需能力');
    }
  }
];

export function CollaborationMemberWorkspace({
  collaborationId,
  members,
  membersLoading,
  agentsById,
  users,
  currentUserId,
  currentUserName,
  canInvite,
  onInvite,
  onInviteAgents,
  onRemoveMember,
  removingMemberKey,
  matters,
  references,
  onPreviewReference
}: {
  collaborationId?: string;
  members?: CollaboratorView[];
  membersLoading?: boolean;
  agentsById: ReadonlyMap<string, AgentCatalogView>;
  users: UserDTO[];
  currentUserId?: string;
  currentUserName?: string;
  canInvite: boolean;
  onInvite: () => void;
  onInviteAgents: () => void;
  onRemoveMember: (member: CollaborationMemberDisplay) => void;
  removingMemberKey?: string;
  matters: MatterView[];
  references: CollaborationReferenceItem[];
  onPreviewReference?: (item: CollaborationReferenceItem) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [filter, setFilter] = useState<CollaborationMemberFilter>('all');
  const [role, setRole] = useState<CollaborationMemberRoleView | 'all'>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'default' | 'name'>('default');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [detailKey, setDetailKey] = useState<string>();

  const usersById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const canManage = canManageCollaborationMembers(members, currentUserId);
  const stats = useMemo(() => buildCollaborationMemberStats(members), [members]);
  const displays = useMemo(
    () =>
      visibleCollaborationMembers(members).map((member) =>
        resolveCollaborationMemberDisplay(member, {
          agentsById,
          usersById,
          currentUserId,
          currentUserName,
          canManage
        })
      ),
    [agentsById, canManage, currentUserId, currentUserName, members, usersById]
  );
  const filtered = useMemo(
    () =>
      filterCollaborationMembers(displays, { filter, query, role }).sort((left, right) =>
        sort === 'name' ? left.name.localeCompare(right.name, interfaceLocale()) : 0
      ),
    [displays, filter, query, role, sort]
  );
  const detailMember = displays.find((member) => member.key === detailKey);
  const detailOpen = Boolean(detailKey);
  const closeDetail = () => setDetailKey(undefined);
  const loadingFirstPage = Boolean(membersLoading) && displays.length === 0;

  return (
    <section className="collaboration-member-workspace" aria-label={interfaceCopy('会话成员')}>
      <div className="collaboration-workspace-content">
        <div className="collaboration-member-stats">
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-primary" aria-hidden>
              <Users size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                {interfaceCopy('全部成员 ')}
                <small>{stats.total}</small>
              </strong>
              <small>
                {stats.humanCount}
                {interfaceCopy(' 人类成员 · ')}
                {stats.agentCount}
                {interfaceCopy(' 智能体')}
              </small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-success" aria-hidden>
              <UserCheck size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                {interfaceCopy('当前参与 ')}
                <small>{stats.activeCount}</small>
              </strong>
              <small>{interfaceCopy('正在执行任务的成员')}</small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-warning" aria-hidden>
              <Handshake size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                {interfaceCopy('长期成员 ')}
                <small>{stats.longtermCount}</small>
              </strong>
              <small>{interfaceCopy('已加入当前会话')}</small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-runtime" aria-hidden>
              <Puzzle size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                {interfaceCopy('按需能力 ')}
                <small>{stats.onDemandCount}</small>
              </strong>
              <small>{interfaceCopy('可随时召唤的能力')}</small>
            </span>
          </div>
        </div>

        <CatalogBrowseControls
          searchLabel="搜索成员"
          searchPlaceholder={interfaceCopy('搜索成员名称、简介或擅长领域')}
          searchValue={query}
          onSearchChange={setQuery}
          filterLabel="成员类型筛选"
          options={MEMBER_FILTER_TABS.map((tab) => ({
            ...tab,
            label: `${tab.label}（${
              tab.value === 'all'
                ? stats.total
                : tab.value === 'human'
                  ? stats.humanCount
                  : tab.value === 'agent'
                    ? stats.agentCount
                    : stats.onDemandCount
            }）`
          }))}
          value={filter}
          onFilterChange={setFilter}
          searchActions={
            <>
              <CatalogViewControls
                label={interfaceCopy('成员')}
                sort={sort}
                sortOptions={[
                  { value: 'default', label: interfaceCopy('默认排序') },
                  { value: 'name', label: interfaceCopy('名称排序') }
                ]}
                onSortChange={setSort}
                layout={layout}
                onLayoutChange={setLayout}
              />
              <Select
                className="collaboration-member-role-select"
                value={role}
                onChange={setRole}
                options={MEMBER_ROLE_OPTIONS}
                aria-label={interfaceCopy('按角色筛选')}
              />
            </>
          }
        />

        {loadingFirstPage ? (
          <div className="collaboration-member-loading" aria-label={interfaceCopy('成员加载中')}>
            {[0, 1, 2].map((row) => (
              <div className="collaboration-member-loading-row" key={row}>
                <Skeleton.Avatar active size={36} />
                <Skeleton active title={false} paragraph={{ rows: 1, width: ['72%'] }} />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <section className="collaboration-member-section" aria-label={interfaceCopy('成员列表')}>
            <header>
              <div>
                <strong>{interfaceCopy('成员列表')}</strong>
                <small>{interfaceCopy('查看当前会话的成员与智能体')}</small>
              </div>
            </header>
            <div className="collaboration-member-table-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <span>
                    <strong>
                      {displays.length === 0
                        ? interfaceCopy('还没有会话成员')
                        : interfaceCopy('没有符合筛选条件的成员')}
                    </strong>
                    <small>
                      {displays.length === 0
                        ? interfaceCopy('邀请团队成员或添加智能体，加入当前会话')
                        : interfaceCopy('调整筛选条件或搜索关键词后再试')}
                    </small>
                  </span>
                }
              />
              {displays.length === 0 && canInvite ? (
                <ControlButton
                  className="collaboration-member-btn is-soft"
                  htmlType="button"
                  onClick={onInvite}
                >
                  <Plus size={14} aria-hidden />
                  {interfaceCopy(' 邀请成员')}
                </ControlButton>
              ) : null}
            </div>
          </section>
        ) : (
          <section className="collaboration-member-section" aria-label={interfaceCopy('成员列表')}>
            <header>
              <div>
                <strong>{interfaceCopy('成员列表')}</strong>
                <small>{interfaceCopy('查看当前会话的成员与智能体')}</small>
              </div>
            </header>
            <CatalogLayout layout={layout} surface="outlined" iconTone="transparent">
              <div
                className="collaboration-catalog-list"
                data-layout={layout}
                aria-label={interfaceCopy('会话成员列表')}
              >
                {filtered.map((member) => (
                  <div key={member.key} data-removable={member.removable ? 'true' : 'false'}>
                    <CatalogItem
                      ariaLabel={`查看成员 ${member.name}`}
                      item={{
                        title: member.name,
                        description: member.bio || member.secondary || '暂无简介',
                        icon: <MemberAvatar member={member} />,
                        source: member.roleLabel,
                        status: member.presenceLabel,
                        tags: [member.type === 'agent' ? '智能体' : '人类', ...member.expertise],
                        meta: member.joinedAtLabel ? `加入于 ${member.joinedAtLabel}` : undefined
                      }}
                      onOpen={() => setDetailKey(member.key)}
                      actions={
                        <Dropdown
                          trigger={['click']}
                          menu={{
                            items: [
                              {
                                key: 'detail',
                                icon: <Eye size={14} aria-hidden />,
                                label: interfaceCopy('查看详情')
                              },
                              ...(member.removable
                                ? [
                                    {
                                      key: 'remove',
                                      icon: <Trash2 size={14} aria-hidden />,
                                      label: interfaceCopy('移除成员'),
                                      danger: true
                                    }
                                  ]
                                : [])
                            ],
                            onClick: ({ key, domEvent }) => {
                              domEvent.stopPropagation();
                              if (key === 'detail') setDetailKey(member.key);
                              if (key === 'remove') onRemoveMember(member);
                            }
                          }}
                        >
                          <IconButton
                            htmlType="button"
                            label={interfaceCopy('{{v0}} 的更多操作', { v0: member.name })}
                            onClick={(event) => event.stopPropagation()}
                            size="small"
                            icon={
                              removingMemberKey === member.key ? (
                                '…'
                              ) : (
                                <MoreHorizontal size={16} aria-hidden />
                              )
                            }
                          />
                        </Dropdown>
                      }
                    />
                  </div>
                ))}
              </div>
            </CatalogLayout>
          </section>
        )}

        <footer className="collaboration-member-invite">
          <span className="collaboration-member-invite-icon" aria-hidden>
            <UserRound size={18} />
          </span>
          <div className="collaboration-member-invite-copy">
            <strong>{interfaceCopy('邀请成员')}</strong>
            <small>{interfaceCopy('邀请团队成员或添加新的智能体能力')}</small>
          </div>
          <div className="collaboration-member-invite-actions">
            <ControlButton
              htmlType="button"
              className="collaboration-member-btn is-primary"
              disabled={!canInvite}
              onClick={onInvite}
            >
              <UserRoundPlus size={14} aria-hidden />
              {interfaceCopy(' 邀请成员')}
            </ControlButton>
            <ControlButton
              htmlType="button"
              className="collaboration-member-btn is-soft"
              disabled={!canInvite}
              onClick={onInviteAgents}
            >
              <Bot size={14} aria-hidden />
              {interfaceCopy(' 添加智能体')}
            </ControlButton>
          </div>
        </footer>
      </div>
      <CollaborationMemberDetailDrawer
        collaborationId={collaborationId}
        member={detailMember}
        open={detailOpen}
        usersById={usersById}
        matters={matters}
        references={references}
        onPreviewReference={onPreviewReference}
        canRemove={Boolean(detailMember?.removable)}
        removing={Boolean(detailMember && removingMemberKey === detailMember.key)}
        onRemove={() => {
          if (detailMember) onRemoveMember(detailMember);
        }}
        onClose={closeDetail}
      />
    </section>
  );
}

const MEMBER_AVATAR_TONES = ['primary', 'runtime', 'success', 'warning'] as const;

function MemberAvatar({ member }: { member: CollaborationMemberDisplay }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (member.type === 'agent') {
    const tone =
      MEMBER_AVATAR_TONES[
        Math.abs([...member.member.principal.id].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)) %
          MEMBER_AVATAR_TONES.length
      ];
    return (
      <span className={`collaboration-member-avatar is-agent is-${tone}`} aria-hidden>
        {member.agent?.avatarUrl ? <img src={member.agent.avatarUrl} alt="" /> : <Bot size={19} />}
      </span>
    );
  }
  return (
    <span className="collaboration-member-avatar is-human" aria-hidden>
      <NameAvatar fullText={member.name} fallbackText={member.name.slice(0, 1) || '员'} size={38} />
    </span>
  );
}
