import { describe, expect, it } from 'vitest';
import type { AgentCatalogView, CollaboratorView, UserDTO } from '@keeco/shared/api';
import {
  buildCollaborationMemberStats,
  canManageCollaborationMembers,
  collaborationMemberRoleLabel,
  collaborationMemberRoleView,
  collaborationMemberPresence,
  describeCollaborationMemberLastActive,
  filterCollaborationMembers,
  isCollaborationMemberRemovable,
  mattersLedByCollaborationMember,
  resolveCollaborationMemberDisplay,
  visibleCollaborationMembers
} from './collaborationMemberModel';

function member(
  type: CollaboratorView['principal']['type'],
  id: string,
  name: string,
  overrides: Partial<CollaboratorView> = {}
): CollaboratorView {
  return {
    collaborationId: 'collaboration-1',
    principal: { type, id },
    displayName: name,
    role: 'contributor',
    scope: 'collaboration',
    scopeId: '',
    status: 'active',
    addedBy: { type: 'human', id: 'me' },
    reason: '',
    joinedAt: '2026-08-29T00:00:00Z',
    ...overrides
  };
}

function agent(
  id: string,
  name: string,
  overrides: Partial<AgentCatalogView> = {}
): AgentCatalogView {
  return {
    id,
    name,
    subtitle: `${name}副标题`,
    description: `${name}简介`,
    plugin: 'office',
    department: '',
    tags: ['需求分析', '方案设计'],
    listTags: [],
    icon: '',
    accent: '',
    rating: 0,
    usageCount: 0,
    launchRoute: '',
    launchQuery: {},
    status: 'enabled',
    sortOrder: 0,
    createdAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z',
    ...overrides
  } as AgentCatalogView;
}

function user(id: string, overrides: Partial<UserDTO> = {}): UserDTO {
  return {
    id,
    tenantId: 'tenant-1',
    email: `${id}@company.com`,
    displayName: id,
    status: 'active',
    createdAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z',
    ...overrides
  };
}

describe('visibleCollaborationMembers', () => {
  it('keeps active and invited rows and drops removed, completed and host accounts', () => {
    const visible = visibleCollaborationMembers([
      member('human', 'u1', '周鹏'),
      member('agent', 'a1', 'KeeCo'),
      member('human', 'u2', '李思宇', { status: 'invited' }),
      member('human', 'u3', '王雨', { status: 'removed' }),
      member('agent', 'a2', '数据分析助手', { status: 'completed' })
    ]);
    expect(visible.map((item) => item.displayName)).toEqual(['周鹏', '李思宇']);
  });
});

describe('buildCollaborationMemberStats', () => {
  it('counts humans, agents, active, longterm and on-demand members', () => {
    const stats = buildCollaborationMemberStats([
      member('human', 'u1', '周鹏', { role: 'owner' }),
      member('human', 'u2', '李思宇'),
      member('agent', 'a1', '产品助手'),
      member('agent', 'a2', '数据分析助手', { scope: 'task' }),
      member('human', 'u3', '王雨', { status: 'invited' })
    ]);
    expect(stats).toEqual({
      total: 5,
      humanCount: 3,
      agentCount: 2,
      activeCount: 4,
      longtermCount: 4,
      onDemandCount: 1
    });
  });

  it('returns zeros without members', () => {
    expect(buildCollaborationMemberStats(undefined)).toEqual({
      total: 0,
      humanCount: 0,
      agentCount: 0,
      activeCount: 0,
      longtermCount: 0,
      onDemandCount: 0
    });
  });
});

describe('collaborationMemberRoleView', () => {
  it('maps owner, human, longterm agent and on-demand capability', () => {
    expect(collaborationMemberRoleView(member('human', 'u1', '周鹏', { role: 'owner' }))).toBe(
      'owner'
    );
    expect(collaborationMemberRoleView(member('human', 'u2', '李思宇'))).toBe('member');
    expect(collaborationMemberRoleView(member('agent', 'a1', '产品助手'))).toBe('longterm');
    expect(collaborationMemberRoleView(member('agent', 'a2', '取数助手', { scope: 'task' }))).toBe(
      'ondemand'
    );
    expect(collaborationMemberRoleLabel('longterm')).toBe('长期智能体');
    expect(collaborationMemberRoleLabel('ondemand')).toBe('按需能力');
  });
});

describe('collaborationMemberPresence', () => {
  it('maps invited to pending and everything else to online', () => {
    expect(collaborationMemberPresence(member('human', 'u1', '周鹏'))).toBe('online');
    expect(
      collaborationMemberPresence(member('human', 'u2', '李思宇', { status: 'invited' }))
    ).toBe('invited');
  });
});

describe('canManageCollaborationMembers and isCollaborationMemberRemovable', () => {
  it('requires an active collaboration-scoped human member', () => {
    expect(canManageCollaborationMembers([member('human', 'me', '我')], 'me')).toBe(true);
    expect(
      canManageCollaborationMembers([member('human', 'me', '我', { scope: 'task' })], 'me')
    ).toBe(false);
    expect(canManageCollaborationMembers([member('agent', 'a1', '产品助手')], 'me')).toBe(false);
  });

  it('lets a manager remove agents and other humans but not self', () => {
    expect(isCollaborationMemberRemovable(member('agent', 'a1', '产品助手'), true, 'me')).toBe(
      true
    );
    expect(isCollaborationMemberRemovable(member('human', 'u2', '李思宇'), true, 'me')).toBe(true);
    expect(isCollaborationMemberRemovable(member('human', 'me', '我'), true, 'me')).toBe(false);
    expect(isCollaborationMemberRemovable(member('human', 'u2', '李思宇'), false, 'me')).toBe(
      false
    );
  });
});

describe('resolveCollaborationMemberDisplay', () => {
  it('enriches agents with catalog expertise and bio', () => {
    const display = resolveCollaborationMemberDisplay(member('agent', 'a1', ''), {
      agentsById: new Map([['a1', agent('a1', '产品助手')]])
    });
    expect(display.name).toBe('产品助手');
    expect(display.roleView).toBe('longterm');
    expect(display.expertise).toEqual(['需求分析', '方案设计']);
    expect(display.bio).toBe('产品助手简介');
    expect(display.presenceLabel).toBe('在线');
    expect(display.joinedAtLabel).toBeTruthy();
  });

  it('marks invited members as pending and resolves human email', () => {
    const display = resolveCollaborationMemberDisplay(
      member('human', 'u2', '李思宇', { status: 'invited' }),
      { usersById: new Map([['u2', user('u2')]]), currentUserId: 'me', canManage: true }
    );
    expect(display.presence).toBe('invited');
    expect(display.presenceLabel).toBe('待加入');
    expect(display.secondary).toBe('u2@company.com');
    expect(display.removable).toBe(true);
  });

  it('resolves the current user display name and keeps self non-removable', () => {
    const display = resolveCollaborationMemberDisplay(member('human', 'me', ''), {
      currentUserId: 'me',
      currentUserName: '周鹏',
      canManage: true
    });
    expect(display.name).toBe('周鹏');
    expect(display.isCurrentUser).toBe(true);
    expect(display.removable).toBe(false);
  });

  it('surfaces last activity from catalog and directory data', () => {
    const agentDisplay = resolveCollaborationMemberDisplay(member('agent', 'a1', '产品助手'), {
      agentsById: new Map([['a1', agent('a1', '产品助手', { lastUsedAt: '2026-09-10T01:24:00Z' })]])
    });
    expect(describeCollaborationMemberLastActive(agentDisplay)).toContain('最近活跃');
    const humanDisplay = resolveCollaborationMemberDisplay(member('human', 'u2', '李思宇'), {
      usersById: new Map([['u2', user('u2', { lastLoginAt: '2026-09-09T02:00:00Z' })]])
    });
    expect(describeCollaborationMemberLastActive(humanDisplay)).toContain('最近活跃');
    const bare = resolveCollaborationMemberDisplay(member('human', 'u3', '王雨'));
    expect(describeCollaborationMemberLastActive(bare)).toBeUndefined();
  });
});

describe('filterCollaborationMembers', () => {
  const displays = [
    member('human', 'u1', '周鹏', { role: 'owner' }),
    member('human', 'u2', '李思宇'),
    member('agent', 'a1', '产品助手'),
    member('agent', 'a2', '数据分析助手', { scope: 'task' }),
    member('human', 'u3', '王雨', { status: 'invited' })
  ].map((item) => resolveCollaborationMemberDisplay(item));

  it('filters by member kind tabs', () => {
    expect(
      filterCollaborationMembers(displays, { filter: 'human', query: '', role: 'all' })
    ).toHaveLength(3);
    expect(
      filterCollaborationMembers(displays, { filter: 'agent', query: '', role: 'all' })
    ).toHaveLength(2);
    expect(
      filterCollaborationMembers(displays, { filter: 'ondemand', query: '', role: 'all' })
    ).toHaveLength(1);
  });

  it('filters by role and keyword', () => {
    expect(
      filterCollaborationMembers(displays, { filter: 'all', query: '', role: 'owner' }).map(
        (item) => item.name
      )
    ).toEqual(['周鹏']);
    expect(
      filterCollaborationMembers(displays, { filter: 'all', query: '数据分析', role: 'all' }).map(
        (item) => item.name
      )
    ).toEqual(['数据分析助手']);
  });
});

describe('mattersLedByCollaborationMember', () => {
  it('matches matters by accountable owner principal', () => {
    const displays = [
      resolveCollaborationMemberDisplay(member('human', 'u1', '周鹏')),
      resolveCollaborationMemberDisplay(member('agent', 'a1', '产品助手'))
    ];
    const matters = [
      {
        matterId: 'm1',
        accountableOwner: { type: 'human', id: 'u1' }
      },
      {
        matterId: 'm2',
        accountableOwner: { type: 'agent', id: 'a1' }
      },
      {
        matterId: 'm3',
        accountableOwner: { type: 'human', id: 'u2' }
      }
    ] as never[];
    expect(mattersLedByCollaborationMember(matters, displays[0])).toHaveLength(1);
    expect(mattersLedByCollaborationMember(matters, displays[1])).toHaveLength(1);
  });
});
