import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import type { AgentCatalogView, CollaboratorView, MatterView, UserDTO } from '@keeco/shared/api';
import { COLLABORATION_HOST_NAME } from './collaborationHost';

export type CollaborationMemberFilter = 'all' | 'human' | 'agent' | 'ondemand';

export type CollaborationMemberRoleView = 'owner' | 'member' | 'longterm' | 'ondemand';

export type CollaborationMemberPresence = 'online' | 'invited';

export interface CollaborationMemberStats {
  total: number;
  humanCount: number;
  agentCount: number;
  activeCount: number;
  longtermCount: number;
  onDemandCount: number;
}

export interface CollaborationMemberDisplay {
  key: string;
  member: CollaboratorView;
  type: CollaboratorView['principal']['type'];
  name: string;
  secondary: string;
  roleView: CollaborationMemberRoleView;
  roleLabel: string;
  presence: CollaborationMemberPresence;
  presenceLabel: string;
  expertise: string[];
  bio: string;
  joinedAtLabel: string;
  lastActiveLabel?: string;
  agent?: AgentCatalogView;
  user?: UserDTO;
  removable: boolean;
  isCurrentUser: boolean;
}

export interface CollaborationMemberQuery {
  filter: CollaborationMemberFilter;
  query: string;
  role: CollaborationMemberRoleView | 'all';
}

/**
 * Membership rows that participate in the collaboration. Invited members stay
 * visible until they join; the platform host account is never a member.
 */
export function visibleCollaborationMembers(
  members: CollaboratorView[] | undefined
): CollaboratorView[] {
  return (members ?? []).filter(
    (item) =>
      (item.status === 'active' || item.status === 'invited') &&
      item.displayName !== COLLABORATION_HOST_NAME
  );
}

export function buildCollaborationMemberStats(
  members: CollaboratorView[] | undefined
): CollaborationMemberStats {
  const visible = visibleCollaborationMembers(members);
  let humanCount = 0;
  let agentCount = 0;
  let activeCount = 0;
  let longtermCount = 0;
  let onDemandCount = 0;
  for (const item of visible) {
    if (item.principal.type === 'human') humanCount += 1;
    else if (item.principal.type === 'agent') agentCount += 1;
    if (item.status === 'active') activeCount += 1;
    if (item.scope === 'collaboration') longtermCount += 1;
    if (item.scope === 'task') onDemandCount += 1;
  }
  return {
    total: visible.length,
    humanCount,
    agentCount,
    activeCount,
    longtermCount,
    onDemandCount
  };
}

export function collaborationMemberRoleView(member: CollaboratorView): CollaborationMemberRoleView {
  if (member.role === 'owner') return 'owner';
  if (member.principal.type === 'agent') {
    return member.scope === 'task' ? 'ondemand' : 'longterm';
  }
  return 'member';
}

export function collaborationMemberRoleLabel(role: CollaborationMemberRoleView): string {
  return {
    owner: '群主',
    member: '成员',
    longterm: '长期智能体',
    ondemand: '按需能力'
  }[role];
}

export function collaborationMemberPresence(member: CollaboratorView): CollaborationMemberPresence {
  return member.status === 'invited' ? 'invited' : 'online';
}

export function collaborationMemberPresenceLabel(presence: CollaborationMemberPresence): string {
  return presence === 'invited' ? '待加入' : '在线';
}

/**
 * Mirrors the manage rule of `listVisibleCollaborators`: only an active human
 * collaboration-scope member manages membership, and never the current user
 * row itself.
 */
export function canManageCollaborationMembers(
  members: CollaboratorView[] | undefined,
  currentUserId?: string
): boolean {
  return Boolean(
    currentUserId &&
    members?.some(
      (item) =>
        item.principal.type === 'human' &&
        item.principal.id === currentUserId &&
        item.status === 'active' &&
        item.scope === 'collaboration'
    )
  );
}

export function isCollaborationMemberRemovable(
  member: CollaboratorView,
  canManage: boolean,
  currentUserId?: string
): boolean {
  if (!canManage) return false;
  if (member.principal.type === 'agent') return true;
  return member.principal.type === 'human' && member.principal.id !== currentUserId;
}

function formatMemberDate(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(interfaceLocale(), {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
}

export function describeCollaborationMemberLastActive(
  member: CollaborationMemberDisplay
): string | undefined {
  const raw = member.type === 'agent' ? member.agent?.lastUsedAt : member.user?.lastLoginAt;
  const label = formatMemberDate(raw ?? undefined);
  return label ? `最近活跃 ${label}` : undefined;
}

export function resolveCollaborationMemberDisplay(
  member: CollaboratorView,
  context: {
    agentsById?: ReadonlyMap<string, AgentCatalogView>;
    usersById?: ReadonlyMap<string, UserDTO>;
    currentUserId?: string;
    currentUserName?: string;
    canManage?: boolean;
  } = {}
): CollaborationMemberDisplay {
  const { principal } = member;
  const agent = principal.type === 'agent' ? context.agentsById?.get(principal.id) : undefined;
  const user = principal.type === 'human' ? context.usersById?.get(principal.id) : undefined;
  const isCurrentUser = principal.type === 'human' && principal.id === context.currentUserId;
  const fallbackName =
    principal.type === 'agent'
      ? agent?.name || member.displayName || principal.id
      : isCurrentUser
        ? context.currentUserName || member.displayName || principal.id
        : member.displayName || user?.displayName || principal.id;
  const name =
    !member.displayName || member.displayName === principal.id ? fallbackName : member.displayName;
  const roleView = collaborationMemberRoleView(member);
  const expertise =
    principal.type === 'agent' ? (agent?.tags ?? []).filter(Boolean).slice(0, 4) : [];
  const bio =
    principal.type === 'agent'
      ? agent?.description || agent?.subtitle || member.reason || ''
      : member.reason || '';
  const presence = collaborationMemberPresence(member);
  return {
    key: `${principal.type}:${principal.id}`,
    member,
    type: principal.type,
    name,
    secondary: principal.type === 'human' ? user?.email || '' : agent?.subtitle || principal.id,
    roleView,
    roleLabel: collaborationMemberRoleLabel(roleView),
    presence,
    presenceLabel: collaborationMemberPresenceLabel(presence),
    expertise,
    bio,
    joinedAtLabel: formatMemberDate(member.joinedAt),
    agent,
    user,
    removable: isCollaborationMemberRemovable(
      member,
      Boolean(context.canManage),
      context.currentUserId
    ),
    isCurrentUser
  };
}

export function filterCollaborationMembers(
  members: CollaborationMemberDisplay[],
  { filter, query, role }: CollaborationMemberQuery
): CollaborationMemberDisplay[] {
  const keyword = query.trim().toLowerCase();
  return members.filter((member) => {
    if (filter === 'human' && member.type !== 'human') return false;
    if (filter === 'agent' && member.type !== 'agent') return false;
    if (filter === 'ondemand' && member.roleView !== 'ondemand') return false;
    if (role !== 'all' && member.roleView !== role) return false;
    if (keyword) {
      const haystack = [member.name, member.secondary, member.bio, ...member.expertise]
        .filter(Boolean)
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
}

/** 事项归属按 accountableOwner 关联到成员；其余参与关系暂无列表级数据。 */
export function mattersLedByCollaborationMember(
  matters: MatterView[] | undefined,
  member: CollaborationMemberDisplay
): MatterView[] {
  return (matters ?? []).filter(
    (matter) =>
      matter.accountableOwner?.type === member.type &&
      matter.accountableOwner.id === member.member.principal.id
  );
}
