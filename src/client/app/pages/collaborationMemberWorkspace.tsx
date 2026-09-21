import { Dropdown, Empty, Input, Select, Skeleton } from 'antd';
import type { AaasAgentView, CollaboratorView, MatterView, UserDTO } from '@tlaic/shared/api';
import { NameAvatar } from '@tlaic/shared/ui';
import {
  Bot,
  Handshake,
  MoreHorizontal,
  Plus,
  Puzzle,
  Search,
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

const MEMBER_FILTER_TABS: Array<{ value: CollaborationMemberFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'human', label: '人类' },
  { value: 'agent', label: '智能体' },
  { value: 'ondemand', label: '按需能力' }
];

const MEMBER_ROLE_OPTIONS: Array<{ value: CollaborationMemberRoleView | 'all'; label: string }> = [
  { value: 'all', label: '全部角色' },
  { value: 'owner', label: '群主' },
  { value: 'member', label: '成员' },
  { value: 'longterm', label: '长期智能体' },
  { value: 'ondemand', label: '按需能力' }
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
  agentsById: ReadonlyMap<string, AaasAgentView>;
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
  const [filter, setFilter] = useState<CollaborationMemberFilter>('all');
  const [role, setRole] = useState<CollaborationMemberRoleView | 'all'>('all');
  const [query, setQuery] = useState('');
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
    () => filterCollaborationMembers(displays, { filter, query, role }),
    [displays, filter, query, role]
  );
  const detailMember = displays.find((member) => member.key === detailKey);
  const detailOpen = Boolean(detailKey);
  const closeDetail = () => setDetailKey(undefined);
  const loadingFirstPage = Boolean(membersLoading) && displays.length === 0;

  return (
    <section className="collaboration-member-workspace" aria-label="协作成员">
      <div className="collaboration-workspace-content">
        <div className="collaboration-member-stats">
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-primary" aria-hidden>
              <Users size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                全部成员 <small>{stats.total}</small>
              </strong>
              <small>
                {stats.humanCount} 人类成员 · {stats.agentCount} 智能体
              </small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-success" aria-hidden>
              <UserCheck size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                当前参与 <small>{stats.activeCount}</small>
              </strong>
              <small>正在协作中的成员</small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-warning" aria-hidden>
              <Handshake size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                长期成员 <small>{stats.longtermCount}</small>
              </strong>
              <small>稳定参与本协作</small>
            </span>
          </div>
          <div className="collaboration-member-stat">
            <span className="collaboration-member-stat-icon is-runtime" aria-hidden>
              <Puzzle size={17} />
            </span>
            <span className="collaboration-member-stat-copy">
              <strong>
                按需能力 <small>{stats.onDemandCount}</small>
              </strong>
              <small>可随时召唤的能力</small>
            </span>
          </div>
        </div>

        <div className="collaboration-member-toolbar">
          <div className="collaboration-member-tabs" role="tablist" aria-label="成员类型筛选">
            {MEMBER_FILTER_TABS.map((tab) => {
              const count =
                tab.value === 'all'
                  ? stats.total
                  : tab.value === 'human'
                    ? stats.humanCount
                    : tab.value === 'agent'
                      ? stats.agentCount
                      : stats.onDemandCount;
              const active = filter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? 'is-active' : undefined}
                  onClick={() => setFilter(tab.value)}
                >
                  {tab.label}（{count}）
                </button>
              );
            })}
          </div>
          <div className="collaboration-member-toolbar-controls">
            <Input
              className="collaboration-member-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
              placeholder="搜索成员..."
              prefix={<Search size={14} aria-hidden />}
              aria-label="搜索成员"
            />
            <Select
              className="collaboration-member-role-select"
              value={role}
              onChange={setRole}
              options={MEMBER_ROLE_OPTIONS}
              aria-label="按角色筛选"
            />
          </div>
        </div>

        {loadingFirstPage ? (
          <div className="collaboration-member-loading" aria-label="成员加载中">
            {[0, 1, 2].map((row) => (
              <div className="collaboration-member-loading-row" key={row}>
                <Skeleton.Avatar active size={36} />
                <Skeleton active title={false} paragraph={{ rows: 1, width: ['72%'] }} />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <section className="collaboration-member-section" aria-label="成员列表">
            <header>
              <div>
                <strong>成员列表</strong>
                <small>人类与智能体共同参与本协作</small>
              </div>
            </header>
            <div className="collaboration-member-table-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <span>
                    <strong>
                      {displays.length === 0 ? '还没有协作成员' : '没有符合筛选条件的成员'}
                    </strong>
                    <small>
                      {displays.length === 0
                        ? '邀请团队成员或添加智能体，共同参与本协作'
                        : '调整筛选条件或搜索关键词后再试'}
                    </small>
                  </span>
                }
              />
              {displays.length === 0 && canInvite ? (
                <button
                  className="collaboration-member-btn is-soft"
                  type="button"
                  onClick={onInvite}
                >
                  <Plus size={14} aria-hidden /> 邀请成员
                </button>
              ) : null}
            </div>
          </section>
        ) : (
          <section className="collaboration-member-section" aria-label="成员列表">
            <header>
              <div>
                <strong>成员列表</strong>
                <small>人类与智能体共同参与本协作</small>
              </div>
            </header>
            <div className="collaboration-member-table-scroll">
              <table className="collaboration-member-table" aria-label="协作成员列表">
                <thead>
                  <tr>
                    <th scope="col">成员</th>
                    <th scope="col">角色</th>
                    <th scope="col">参与状态</th>
                    <th scope="col">擅长领域 / 简介</th>
                    <th scope="col">加入时间</th>
                    <th scope="col" aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((member) => (
                    <tr
                      key={member.key}
                      tabIndex={0}
                      aria-label={`查看成员 ${member.name}`}
                      data-removable={member.removable ? 'true' : 'false'}
                      onClick={() => setDetailKey(member.key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setDetailKey(member.key);
                        }
                      }}
                    >
                      <td>
                        <div className="collaboration-member-identity">
                          <MemberAvatar member={member} />
                          <div className="collaboration-member-identity-copy">
                            <strong>
                              <span title={member.name}>{member.name}</span>
                              {member.type === 'agent' ? <em className="is-ai">AI</em> : null}
                            </strong>
                            {member.secondary ? <small>{member.secondary}</small> : null}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`collaboration-member-role is-${member.roleView}`}>
                          {member.roleLabel}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`collaboration-member-presence is-${member.presence}`}
                          aria-label={member.presenceLabel}
                        >
                          {member.presenceLabel}
                        </span>
                      </td>
                      <td>
                        <div className="collaboration-member-expertise">
                          {member.expertise.length > 0 ? (
                            <strong>{member.expertise.join('、')}</strong>
                          ) : !member.bio ? (
                            <span>—</span>
                          ) : null}
                          {member.bio ? <small>{member.bio}</small> : null}
                        </div>
                      </td>
                      <td className="collaboration-member-joined">{member.joinedAtLabel || '—'}</td>
                      <td className="collaboration-member-actions">
                        <Dropdown
                          trigger={['click']}
                          menu={{
                            items: [
                              {
                                key: 'detail',
                                icon: <Eye size={14} aria-hidden />,
                                label: '查看详情'
                              },
                              ...(member.removable
                                ? [
                                    {
                                      key: 'remove',
                                      icon: <Trash2 size={14} aria-hidden />,
                                      label: '移除成员',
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
                          <button
                            type="button"
                            className="collaboration-member-more"
                            aria-label={`${member.name} 的更多操作`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            {removingMemberKey === member.key ? (
                              '…'
                            ) : (
                              <MoreHorizontal size={16} aria-hidden />
                            )}
                          </button>
                        </Dropdown>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <footer className="collaboration-member-invite">
          <span className="collaboration-member-invite-icon" aria-hidden>
            <UserRound size={18} />
          </span>
          <div className="collaboration-member-invite-copy">
            <strong>邀请成员</strong>
            <small>邀请团队成员或添加新的智能体能力</small>
          </div>
          <div className="collaboration-member-invite-actions">
            <button
              type="button"
              className="collaboration-member-btn is-primary"
              disabled={!canInvite}
              onClick={onInvite}
            >
              <UserRoundPlus size={14} aria-hidden /> 邀请成员
            </button>
            <button
              type="button"
              className="collaboration-member-btn is-soft"
              disabled={!canInvite}
              onClick={onInviteAgents}
            >
              <Bot size={14} aria-hidden /> 添加智能体
            </button>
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
