import { FolderOpenOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import type { ProColumns, ProFormInstance } from '@keeco/components/advanced/ProControls';
import {
  ProDescriptions,
  ProFormDependency,
  ProFormDigit,
  ProFormRadio,
  ProFormText,
  ProFormTreeSelect,
  QueryFilter
} from '@keeco/components/advanced/ProControls';
import {
  type MemberGovernanceItem,
  type TeamGovernanceNode,
  type TeamRequest
} from '@keeco/shared/api';
import {
  buildTeamTree,
  formatCost,
  formatTokens,
  teamAncestors,
  teamSubtreeIds,
  type TeamTreeNode
} from '@keeco/shared/domain';
import {
  useCreateTeam,
  useDeleteTeam,
  useMembersGovernance,
  useMoveTeamMembers,
  useRemoveTeamMember,
  useTeams,
  useTenantUsage,
  useUpdateTeam,
  useUpsertQuotaPolicy
} from '@keeco/shared/hooks';
import {
  Alert,
  App,
  Button,
  CopyableText,
  Descriptions,
  Drawer,
  Empty,
  Popover,
  RoleTag,
  Segmented,
  Space,
  StatusTag,
  TableActionGroup,
  Tag,
  Tooltip,
  Tree,
  Typography,
  type TableActionItem
} from '@keeco/components/basic';
import {
  DataProTable,
  ProPageContainer,
  UsageInsightBoard,
  formatBillingPeriodRange
} from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import type { DataNode } from '@keeco/components/basic/types';
import {
  ArrowRightLeft,
  BarChart3,
  Brain,
  CircleHelp,
  ListTree,
  Pencil,
  Plus,
  ToggleLeft,
  ToggleRight,
  Trash2
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type Key } from 'react';
import {
  MEMBER_USAGE_INSIGHT_SECTIONS,
  normalizeUsageInsightTrend,
  usageTotalsToInsightSummary,
  useUsageInsightControls
} from '../shared/UsageInsightHelpers';
import { OrgSyncDrawer } from './teams/OrgSyncDrawer';
import { TeamModelsPanel } from './teams/TeamModelsPanel';
import { TeamUsagePanel } from './teams/TeamUsagePanel';
import './TeamsPage.css';
import { ModalForm } from '@keeco/components/advanced/OverlayForms';

const UNASSIGNED_KEY = '__unassigned__';

interface TeamForm {
  name: string;
  parentTeamId?: string;
  monthlyTokenLimit: number;
  monthlyCostLimitYuan: number;
  memberMonthlyTokenLimit: number;
  memberMonthlyCostLimitYuan: number;
}

interface TeamRenameForm {
  name: string;
}

interface MemberQueryForm {
  email?: string;
  username?: string;
  tags?: string;
}

interface MemberQueryFilters {
  email: string;
  username: string;
  tags: string[];
}

const DEFAULT_MEMBER_QUERY: MemberQueryFilters = {
  email: '',
  username: '',
  tags: []
};

interface ParentTreeOption {
  value: string;
  label: string;
  path?: string;
  children?: ParentTreeOption[];
}

type TeamDrawerPanel = 'models' | 'usage';
type QuotaEditScope = 'team' | 'member';
type MemberQuotaMode = 'inherit' | 'custom';
type MemberScope = 'subtree' | 'direct';

interface TransferMemberForm {
  teamId: string;
  quotaMode: MemberQuotaMode;
  tokenLimit?: number;
  costLimitYuan?: number;
}

interface MemberQuotaForm {
  tokenLimit: number;
  costLimitYuan: number;
}

export default function TeamsPage() {
  const { message } = App.useApp();

  const queryFormRef = useRef<ProFormInstance<MemberQueryForm> | undefined>(undefined);
  const teamsQuery = useTeams();
  const membersQuery = useMembersGovernance();
  const createTeam = useCreateTeam();
  const updateTeam = useUpdateTeam();
  const deleteTeam = useDeleteTeam();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTeam, setEditingTeam] = useState<TeamGovernanceNode | null>(null);
  const [editingQuotaScope, setEditingQuotaScope] = useState<QuotaEditScope | null>(null);
  const [creatingParentTeam, setCreatingParentTeam] = useState<TeamGovernanceNode | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renamingTeam, setRenamingTeam] = useState<TeamGovernanceNode | null>(null);
  const [sidebarExpandedKeys, setSidebarExpandedKeys] = useState<Key[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | undefined>();
  const [treeSearch, setTreeSearch] = useState('');
  const [drawerTeamId, setDrawerTeamId] = useState<string>();
  const [drawerPanel, setDrawerPanel] = useState<TeamDrawerPanel>('models');
  const [transferringMember, setTransferringMember] = useState<MemberGovernanceItem | null>(null);
  const [editingQuotaMember, setEditingQuotaMember] = useState<MemberGovernanceItem | null>(null);
  const [usageMember, setUsageMember] = useState<MemberGovernanceItem | null>(null);
  const [memberScope, setMemberScope] = useState<MemberScope>('subtree');
  const [orgSyncOpen, setOrgSyncOpen] = useState(false);
  const [queryFilters, setQueryFilters] = useState<MemberQueryFilters>(DEFAULT_MEMBER_QUERY);
  const moveMembers = useMoveTeamMembers();
  const upsertQuotaPolicy = useUpsertQuotaPolicy();

  const teams = useMemo(() => teamsQuery.data ?? [], [teamsQuery.data]);
  const allMembers = useMemo(() => membersQuery.data?.members ?? [], [membersQuery.data?.members]);
  const teamTree = useMemo(() => buildTeamTree(teams), [teams]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const membersByTeamId = useMemo(() => {
    const map = new Map<string, MemberGovernanceItem[]>();
    for (const member of allMembers) {
      for (const teamId of member.teamIds) {
        const list = map.get(teamId) ?? [];
        list.push(member);
        map.set(teamId, list);
      }
    }
    return map;
  }, [allMembers]);

  const unassignedMembers = useMemo(
    () => allMembers.filter((m) => m.teamIds.length === 0),
    [allMembers]
  );

  const memberStatsByTeamId = useMemo(() => {
    const stats = new Map<string, { direct: number; total: number }>();
    const walk = (node: TeamTreeNode): Set<string> => {
      const direct = membersByTeamId.get(node.id)?.length ?? 0;
      const memberIds = new Set((membersByTeamId.get(node.id) ?? []).map((member) => member.id));
      for (const child of node.children ?? []) {
        for (const memberId of walk(child)) memberIds.add(memberId);
      }
      stats.set(node.id, { direct, total: memberIds.size });
      return memberIds;
    };
    for (const root of teamTree) walk(root);
    return stats;
  }, [membersByTeamId, teamTree]);

  const selectedTeamNode = useMemo(() => {
    if (!selectedKey || selectedKey === UNASSIGNED_KEY) return null;
    return findTeamNode(teamTree, selectedKey);
  }, [selectedKey, teamTree]);

  const scopedMembers = useMemo(() => {
    // 未选中团队时默认展示全部成员（通讯录常显）。
    if (!selectedKey) return allMembers;
    if (selectedKey === UNASSIGNED_KEY) return unassignedMembers;
    if (!selectedTeamNode) return [];

    if (memberScope === 'direct') {
      return membersByTeamId.get(selectedKey) ?? [];
    }
    const ids = teamSubtreeIds(teams, selectedKey);
    const seen = new Set<string>();
    const result: MemberGovernanceItem[] = [];
    for (const id of ids) {
      for (const member of membersByTeamId.get(id) ?? []) {
        if (!seen.has(member.id)) {
          seen.add(member.id);
          result.push(member);
        }
      }
    }
    return result;
  }, [
    selectedKey,
    selectedTeamNode,
    memberScope,
    teams,
    membersByTeamId,
    unassignedMembers,
    allMembers
  ]);

  const queryActive = useMemo(() => hasQuery(queryFilters), [queryFilters]);

  /** Global search ignores the left-tree org scope so people are findable across teams. */
  const displayedMembers = useMemo(() => {
    if (queryActive) {
      return allMembers.filter((member) => memberMatchesQuery(member, queryFilters));
    }
    return scopedMembers;
  }, [allMembers, queryActive, queryFilters, scopedMembers]);

  const showTeamPathColumn =
    queryActive || (selectedKey !== UNASSIGNED_KEY && memberScope === 'subtree');

  const treeSearchNeedle = treeSearch.trim();
  const filteredTeamTree = useMemo(
    () => filterTeamTreeByName(teamTree, treeSearchNeedle),
    [teamTree, treeSearchNeedle]
  );
  const treeSearchActive = treeSearchNeedle.length > 0;
  const unassignedVisible = !treeSearchActive || includesIgnoreCase('未分配', treeSearchNeedle);

  const sidebarTreeData = useMemo<DataNode[]>(() => {
    const treeNodes = teamTreeToSidebarNodes(
      filteredTeamTree,
      (teamId) => memberStatsByTeamId.get(teamId)?.direct ?? 0
    );
    if (unassignedVisible) {
      treeNodes.push({
        key: UNASSIGNED_KEY,
        icon: <FolderOpenOutlined aria-hidden />,
        title: (
          <span className="tenant-teams-tree-node-title">
            <span className="tenant-teams-tree-node-name">未分配</span>
            <Typography.Text type="secondary" className="tenant-teams-tree-node-meta">
              {unassignedMembers.length > 0 ? `${unassignedMembers.length} 人` : null}
            </Typography.Text>
          </span>
        ),
        isLeaf: true
      });
    }
    return treeNodes;
  }, [filteredTeamTree, memberStatsByTeamId, unassignedMembers.length, unassignedVisible]);

  const treeExpandedKeys = useMemo(() => {
    if (!treeSearchActive) return sidebarExpandedKeys;
    return collectExpandableTeamKeys(filteredTeamTree);
  }, [filteredTeamTree, sidebarExpandedKeys, treeSearchActive]);

  const treeHasVisibleNodes = sidebarTreeData.length > 0;

  const drawerTeam = useMemo(() => teams.find((t) => t.id === drawerTeamId), [teams, drawerTeamId]);

  const teamSelectOptions = useMemo<ParentTreeOption[]>(() => {
    const fullTree = buildTeamTree(teams);
    const toOption = (node: TeamTreeNode): ParentTreeOption => ({
      value: node.id,
      label: node.name,
      path: formatTeamPath(teams, node),
      children: (node.children ?? []).map(toOption)
    });
    return fullTree.map(toOption);
  }, [teams]);

  const parentOptions = useMemo<ParentTreeOption[]>(() => {
    const fullTree = buildTeamTree(teams);
    const excluded = editingTeam ? teamSubtreeIds(teams, editingTeam.id) : new Set<string>();
    const toOption = (node: TeamTreeNode): ParentTreeOption | null => {
      if (excluded.has(node.id)) return null;
      const children = (node.children ?? [])
        .map(toOption)
        .filter((c): c is ParentTreeOption => c !== null);
      return { value: node.id, label: node.name, children };
    };
    return fullTree.map(toOption).filter((o): o is ParentTreeOption => o !== null);
  }, [teams, editingTeam]);

  // Auto-select first root team when data loads and nothing is selected
  useEffect(() => {
    if (selectedKey || teamsQuery.isLoading || teams.length === 0) return;
    const firstRoot = teamTree[0];
    if (firstRoot) {
      setSelectedKey(firstRoot.id);
      setSidebarExpandedKeys((cur) => mergeExpandedKeys(cur, firstRoot.id));
    }
  }, [selectedKey, teamsQuery.isLoading, teams.length, teamTree]);

  // Clear selection if selected team vanishes
  useEffect(() => {
    if (!selectedKey || selectedKey === UNASSIGNED_KEY) return;
    if (!findTeamNode(teamTree, selectedKey)) {
      setSelectedKey(undefined);
    }
  }, [selectedKey, teamTree]);

  // Expand sidebar to show the selected node's ancestors
  useEffect(() => {
    if (!selectedKey || selectedKey === UNASSIGNED_KEY) return;
    const ancestorIds = teamAncestors(teams, selectedKey)
      .map((t) => t.id)
      .reverse();
    setSidebarExpandedKeys((cur) => mergeExpandedKeys(cur, ...ancestorIds));
  }, [selectedKey, teams]);

  const selectFromSidebar = (key: string) => {
    setSelectedKey(key);
    if (key !== UNASSIGNED_KEY) {
      const ancestorIds = teamAncestors(teams, key)
        .map((t) => t.id)
        .reverse();
      setSidebarExpandedKeys((cur) => mergeExpandedKeys(cur, ...ancestorIds, key));
    }
    if (!queryActive) {
      setMemberScope('subtree');
    }
  };

  const openCreate = (parentTeam: TeamGovernanceNode | null = null) => {
    setEditingTeam(null);
    setEditingQuotaScope(null);
    setCreatingParentTeam(parentTeam);
    setEditorOpen(true);
  };

  const openEditQuota = (team: TeamGovernanceNode, scope: QuotaEditScope) => {
    setEditingTeam(team);
    setEditingQuotaScope(scope);
    setCreatingParentTeam(null);
    setEditorOpen(true);
  };

  const openRename = (team: TeamGovernanceNode) => {
    setRenamingTeam(team);
    setRenameOpen(true);
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingTeam(null);
    setEditingQuotaScope(null);
    setCreatingParentTeam(null);
  };

  const openTransferMember = (member: MemberGovernanceItem) => {
    setTransferringMember(member);
  };

  const closeTransferMember = () => {
    setTransferringMember(null);
  };

  const openEditMemberQuota = (member: MemberGovernanceItem) => {
    setEditingQuotaMember(member);
  };

  const closeEditMemberQuota = () => {
    setEditingQuotaMember(null);
  };

  const openMemberUsage = (member: MemberGovernanceItem) => {
    setUsageMember(member);
  };

  const closeMemberUsage = () => {
    setUsageMember(null);
  };

  const openTeamDrawer = (team: TeamGovernanceNode, panel: TeamDrawerPanel) => {
    setDrawerTeamId(team.id);
    setDrawerPanel(panel);
  };

  const handleToggleTeamStatus = async (team: TeamGovernanceNode) => {
    const nextStatus = team.status === 'active' ? 'inactive' : 'active';
    try {
      await updateTeam.mutateAsync({
        id: team.id,
        body: teamToRequest(team, { status: nextStatus })
      });
      message.success(nextStatus === 'active' ? '团队已启用' : '团队已停用');
    } catch (err) {
      message.error(teamErrorMessage(err, '切换团队状态失败'));
    }
  };

  const handleDeleteTeam = async (team: TeamGovernanceNode) => {
    try {
      closeEditor();
      await deleteTeam.mutateAsync(team.id);
      message.success('团队已删除');
      if (selectedKey === team.id) setSelectedKey(undefined);
    } catch (err) {
      message.error(teamErrorMessage(err, '删除团队失败'));
    }
  };

  const handleSaveTeamEditor = async (values: TeamForm) => {
    try {
      if (editingTeam && editingQuotaScope) {
        await updateTeam.mutateAsync({
          id: editingTeam.id,
          body: teamQuotaFormToRequest(values, editingTeam, editingQuotaScope)
        });
        message.success(editingQuotaScope === 'team' ? '团队额度已更新' : '成员默认额度已更新');
      } else {
        await createTeam.mutateAsync(teamCreateFormToRequest(values));
        message.success('团队已创建');
      }
      return true;
    } catch (err) {
      message.error(teamErrorMessage(err, '保存团队失败'));
      return false;
    }
  };

  const handleTransferMember = async (values: TransferMemberForm) => {
    if (!transferringMember) return false;
    const currentTeamId = transferringMember.primaryTeamId || transferringMember.teamIds[0];
    try {
      if (values.teamId !== currentTeamId) {
        await moveMembers.mutateAsync({
          teamId: values.teamId,
          body: { userIds: [transferringMember.id], role: 'member' }
        });
      }
      if (values.quotaMode === 'custom') {
        await upsertQuotaPolicy.mutateAsync({
          subjectType: transferringMember.accountId ? 'account' : 'user',
          subjectId: transferringMember.accountId ?? transferringMember.id,
          tokenLimit: values.tokenLimit ?? 0,
          costLimitYuan: values.costLimitYuan ?? 0,
          status: 'active'
        });
        message.success(
          values.teamId === currentTeamId ? '已保存独立额度' : '成员已转移，并保存独立额度'
        );
      } else {
        message.success(
          values.teamId === currentTeamId
            ? '将沿用当前团队成员默认额度'
            : '成员已转移，并继承目标团队额度'
        );
      }
      return true;
    } catch (err) {
      message.error(teamMembersErrorMessage(err, '设置主部门失败，请稍后重试'));
      return false;
    }
  };

  const handleSaveMemberQuota = async (values: MemberQuotaForm) => {
    if (!editingQuotaMember) return false;
    try {
      await upsertQuotaPolicy.mutateAsync({
        subjectType: editingQuotaMember.accountId ? 'account' : 'user',
        subjectId: editingQuotaMember.accountId ?? editingQuotaMember.id,
        tokenLimit: values.tokenLimit ?? 0,
        costLimitYuan: values.costLimitYuan ?? 0,
        status: 'active'
      });
      message.success(`已更新「${editingQuotaMember.displayName}」的独立额度`);
      return true;
    } catch (err) {
      message.error(teamMembersErrorMessage(err, '保存成员额度失败，请稍后重试'));
      return false;
    }
  };

  const formatMemberTeamPaths = (member: MemberGovernanceItem): string => {
    if (member.teamIds.length === 0) return '';
    return member.teamIds
      .map((teamId) => {
        const team = teamById.get(teamId);
        return team
          ? formatTeamPath(teams, team)
          : member.teamNames[member.teamIds.indexOf(teamId)];
      })
      .filter(Boolean)
      .join('、');
  };

  const applyMemberQuery = (values: MemberQueryForm) => {
    setQueryFilters(normalizeMemberQuery(values));
  };

  const resetMemberQuery = () => {
    setQueryFilters(DEFAULT_MEMBER_QUERY);
    queryFormRef.current?.setFieldsValue({
      email: undefined,
      username: undefined,
      tags: undefined
    });
  };

  const memberColumns: ProColumns<MemberGovernanceItem, 'text'>[] = useMemo(
    () => [
      {
        title: '成员',
        dataIndex: 'displayName',
        search: false,
        width: 168,
        render: (_v, member) => <MemberNameCell member={member} />
      },
      ...(showTeamPathColumn
        ? [
            {
              title: '所属团队',
              key: 'teamPath',
              search: false,
              width: 180,
              ellipsis: true,
              render: (_v: unknown, member: MemberGovernanceItem) => (
                <Typography.Text ellipsis style={{ maxWidth: '100%' }}>
                  {formatMemberTeamPaths(member) || '未分配'}
                </Typography.Text>
              )
            } satisfies ProColumns<MemberGovernanceItem, 'text'>
          ]
        : []),
      {
        title: '状态',
        dataIndex: 'status',
        search: false,
        width: 72,
        render: (_v, member) => <StatusTag value={member.status} />
      },
      {
        title: '角色',
        dataIndex: 'roles',
        search: false,
        width: 100,
        render: (_v, member) => (
          <Space size={4} wrap>
            {member.roles.map((role) => (
              <RoleTag key={role} value={role} />
            ))}
            {member.externalRoles.map((role) => (
              <Tag key={`external-${role}`} color="blue">
                {role}
              </Tag>
            ))}
            {member.roles.length === 0 && member.externalRoles.length === 0 ? '—' : null}
          </Space>
        )
      },
      {
        title: '成员额度',
        key: 'quota',
        search: false,
        width: 200,
        render: (_v, member) =>
          member.quotaStatus === 'unavailable' ? (
            '额度策略待核对'
          ) : (
            <QuotaTagsCell
              tokenValue={member.quotaTokenLimit}
              costCents={Math.round(member.quotaCostLimitYuan * 100)}
            />
          )
      },
      {
        title: '本结算周期用量',
        search: false,
        width: 148,
        render: (_v, member) => (
          <span className="tenant-team-member-usage-cell">
            <Space orientation="vertical" size={0}>
              <Typography.Text style={{ fontSize: 'calc(12px * var(--tlaic-font-size-scale, 1))' }}>
                {formatTokens(member.monthlyTokens)}
              </Typography.Text>
              <Typography.Text style={{ fontSize: 'calc(12px * var(--tlaic-font-size-scale, 1))' }}>
                {formatCost(member.monthlyCostCents)}
              </Typography.Text>
            </Space>
            <Button
              type="link"
              size="small"
              className="tenant-team-member-usage-detail"
              icon={<ListTree size={13} aria-hidden />}
              onClick={() => openMemberUsage(member)}
            >
              明细
            </Button>
          </span>
        )
      },
      {
        title: '操作',
        key: 'actions',
        valueType: 'option',
        search: false,
        width: 220,
        fixed: 'right',
        render: (_v, member) => (
          <MemberRowActions
            member={member}
            parentTeamId={
              selectedKey && selectedKey !== UNASSIGNED_KEY && !queryActive
                ? selectedKey
                : member.primaryTeamId || member.teamIds[0] || null
            }
            onTransfer={() => openTransferMember(member)}
            onEditQuota={() => openEditMemberQuota(member)}
          />
        )
      }
    ],
    [showTeamPathColumn, selectedKey, queryActive]
  );

  return (
    <ProPageContainer surface="admin" className="tenant-teams-page">
      <div className="tenant-teams-workspace">
        <div className="tenant-teams-layout">
          <aside className="tenant-teams-tree-panel" aria-label="组织树">
            <div className="tenant-teams-tree-header">
              <Space size={8} wrap>
                <ListTree size={16} aria-hidden />
                <Typography.Text strong className="tenant-teams-tree-title">
                  组织树
                </Typography.Text>
              </Space>
              <Space size={4}>
                <Tooltip title="同步组织架构与成员（在线 / Excel）">
                  <Button
                    size="small"
                    aria-label="同步组织架构"
                    icon={<ArrowRightLeft size={14} aria-hidden />}
                    onClick={() => setOrgSyncOpen(true)}
                  />
                </Tooltip>
                <Tooltip title="新增一级团队">
                  <Button
                    type="primary"
                    size="small"
                    aria-label="新增一级团队"
                    icon={<Plus size={14} aria-hidden />}
                    onClick={() => openCreate(null)}
                  />
                </Tooltip>
              </Space>
            </div>
            <UnifiedSearchInput
              allowClear
              value={treeSearch}
              className="tenant-teams-tree-search"
              placeholder="搜索团队"

              aria-label="搜索团队"
              onChange={(value) => setTreeSearch(value)}
            />
            <div className="tenant-teams-tree-scroll">
              {treeHasVisibleNodes ? (
                <Tree
                  className="tenant-teams-org-tree"
                  showLine={{ showLeafIcon: false }}
                  showIcon
                  blockNode
                  treeData={sidebarTreeData}
                  selectedKeys={selectedKey ? [selectedKey] : []}
                  expandedKeys={treeExpandedKeys}
                  onExpand={(keys) => {
                    if (treeSearchActive) return;
                    setSidebarExpandedKeys(keys);
                  }}
                  onSelect={(keys) => {
                    const nextId = keys[0] ? String(keys[0]) : undefined;
                    if (!nextId) return;
                    selectFromSidebar(nextId);
                  }}
                />
              ) : (
                <Empty
                  className="tenant-teams-tree-empty"
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={treeSearchActive ? '未找到匹配团队' : '暂无团队'}
                >
                  {!treeSearchActive ? (
                    <Button
                      size="small"
                      icon={<ArrowRightLeft size={14} aria-hidden />}
                      onClick={() => setOrgSyncOpen(true)}
                    >
                      同步组织架构
                    </Button>
                  ) : null}
                </Empty>
              )}
            </div>
          </aside>

          <section className="tenant-teams-detail" aria-label="团队成员">
            <QueryFilter<MemberQueryForm>
              formRef={queryFormRef}
              className="tenant-teams-query-filter"
              defaultCollapsed={false}
              span={{ xs: 24, sm: 12, md: 8, lg: 8, xl: 8, xxl: 6 }}
              labelWidth="auto"
              searchText="查询"
              resetText="重置"
              onFinish={async (values) => {
                applyMemberQuery(values);
                return true;
              }}
              onReset={resetMemberQuery}
              initialValues={{ email: undefined, username: undefined, tags: undefined }}
            >
              <ProFormText
                name="email"
                label="邮箱"
                fieldProps={{ allowClear: true, placeholder: '按成员邮箱筛选' }}
              />
              <ProFormText
                name="username"
                label="用户名"
                fieldProps={{ allowClear: true, placeholder: '按用户名 / 显示名筛选' }}
              />
              <ProFormText
                name="tags"
                label="用户标签"
                fieldProps={{ allowClear: true, placeholder: '多个标签用逗号分隔' }}
              />
            </QueryFilter>

            <div className="tenant-teams-detail-scroll">
              {teamsQuery.isError || membersQuery.isError ? (
                <Alert
                  showIcon
                  type="error"
                  title="组织或成员数据加载失败，请刷新重试。当前空列表不代表没有成员。"
                />
              ) : null}
              {queryActive ? (
                <Alert
                  showIcon
                  type="info"
                  className="tenant-teams-search-hint"
                  title="当前为全局成员搜索，结果不受左侧团队选择限制。清空条件后可按选中团队查看。"
                />
              ) : null}
              {!queryActive && selectedTeamNode ? (
                <TeamContextStrip
                  team={selectedTeamNode}
                  teams={teams}
                  memberStats={memberStatsByTeamId.get(selectedTeamNode.id)}
                  updating={updateTeam.isPending}
                  deleting={deleteTeam.isPending}
                  onRename={() => openRename(selectedTeamNode)}
                  onCreateChild={() => openCreate(selectedTeamNode)}
                  onToggleStatus={() => void handleToggleTeamStatus(selectedTeamNode)}
                  onEditTeamQuota={() => openEditQuota(selectedTeamNode, 'team')}
                  onEditMemberQuota={() => openEditQuota(selectedTeamNode, 'member')}
                  onOpenModels={() => openTeamDrawer(selectedTeamNode, 'models')}
                  onOpenUsage={() => openTeamDrawer(selectedTeamNode, 'usage')}
                  onDelete={() => void handleDeleteTeam(selectedTeamNode)}
                />
              ) : null}
              {!queryActive && selectedKey === UNASSIGNED_KEY ? (
                <div className="tenant-teams-context-strip tenant-teams-context-strip--unassigned">
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    未分配成员
                  </Typography.Title>
                  <Typography.Text type="secondary">
                    共 {unassignedMembers.length} 人尚未归属任何团队
                  </Typography.Text>
                </div>
              ) : null}
              <DataProTable<MemberGovernanceItem>
                rowKey="id"
                className="tenant-teams-member-table"
                columns={memberColumns}
                dataSource={displayedMembers}
                loading={teamsQuery.isLoading || membersQuery.isLoading}
                search={false}
                listTitle={
                  queryActive
                    ? '全局搜索结果'
                    : selectedKey === UNASSIGNED_KEY
                      ? '未分配成员'
                      : selectedTeamNode
                        ? '团队成员'
                        : '全部成员'
                }
                total={displayedMembers.length}
                totalUnit="人"
                columnsStateKey="tenant-teams-members-v3"
                sticky={false}
                loadError={
                  (teamsQuery.error ?? membersQuery.error)
                    ? {
                        message: '团队或成员数据加载失败',
                        onRetry: () => {
                          void teamsQuery.refetch();
                          void membersQuery.refetch();
                        }
                      }
                    : null
                }
                options={{
                  reload: () => {
                    void teamsQuery.refetch();
                    void membersQuery.refetch();
                  }
                }}
                toolBarRender={() => [
                  <Tooltip key="member-sync" title="成员随组织架构一同同步（飞书 / 钉钉 / Excel）">
                    <Button
                      icon={<ArrowRightLeft size={14} aria-hidden />}
                      onClick={() => setOrgSyncOpen(true)}
                    >
                      同步成员
                    </Button>
                  </Tooltip>,
                  !queryActive && selectedTeamNode ? (
                    <Segmented
                      key="scope"
                      size="small"
                      value={memberScope}
                      options={[
                        { label: '含下级', value: 'subtree' },
                        { label: '仅直属', value: 'direct' }
                      ]}
                      onChange={(val) => setMemberScope(val as MemberScope)}
                    />
                  ) : null,
                  <HelpButton key="help" />
                ]}
                pagination={{
                  pageSize: 20,
                  showSizeChanger: true,
                  pageSizeOptions: [10, 20, 50]
                }}
                scroll={{ x: 1200 }}
                locale={{
                  emptyText: queryActive
                    ? '未找到匹配成员'
                    : selectedKey === UNASSIGNED_KEY
                      ? '暂无未分配成员'
                      : selectedTeamNode
                        ? memberScope === 'subtree'
                          ? '该团队及下级暂无成员'
                          : '该团队暂无直属成员'
                        : '暂无成员'
                }}
              />
            </div>
          </section>
        </div>
      </div>

      {/* Team detail drawer (models / usage) */}
      <Drawer
        className="tenant-team-detail-drawer"
        rootClassName="tenant-team-detail-drawer-root"
        overlaySize="wide"
        title={
          drawerTeam ? (
            <Space className="tenant-team-detail-drawer-title" size={8} wrap>
              <Typography.Text strong>{drawerTeam.name}</Typography.Text>
              <StatusTag value={drawerTeam.status} />
            </Space>
          ) : (
            '团队详情'
          )
        }
        extra={
          drawerTeam ? (
            <Space size={8}>
              <Button
                size="small"
                icon={<Pencil size={14} aria-hidden />}
                onClick={() => openEditQuota(drawerTeam, 'team')}
              >
                团队额度
              </Button>
              <Button
                size="small"
                icon={<Pencil size={14} aria-hidden />}
                onClick={() => openEditQuota(drawerTeam, 'member')}
              >
                成员额度
              </Button>
            </Space>
          ) : null
        }
        open={Boolean(drawerTeam)}
        onClose={() => setDrawerTeamId(undefined)}
        destroyOnHidden
      >
        {drawerTeam ? (
          <div className="tenant-team-detail-panel">
            <ProDescriptions
              size="small"
              column={{ xs: 1, sm: 2, md: 3 }}
              dataSource={drawerTeam}
              columns={[
                {
                  title: '团队路径',
                  key: 'path',
                  render: () => formatTeamPath(teams, drawerTeam)
                },
                {
                  title: '成员',
                  key: 'members',
                  render: () => `${drawerTeam.memberCount} 人 / 活跃 ${drawerTeam.activeCount}`
                }
              ]}
            />
            {renderTeamDrawerPanel(drawerTeam.id, drawerPanel)}
          </div>
        ) : null}
      </Drawer>

      {/* Member usage drawer */}
      <Drawer
        className="tenant-member-usage-drawer"
        rootClassName="tenant-team-detail-drawer-root"
        overlaySize="wide"
        title={
          usageMember ? (
            <Space className="tenant-team-detail-drawer-title" size={8} wrap>
              <Typography.Text strong>{usageMember.displayName}</Typography.Text>
              <StatusTag value={usageMember.status} />
              <Typography.Text type="secondary">用量明细</Typography.Text>
            </Space>
          ) : (
            '成员用量明细'
          )
        }
        open={Boolean(usageMember)}
        onClose={closeMemberUsage}
        destroyOnHidden
      >
        {usageMember ? (
          <MemberUsageDrawerPanel
            member={usageMember}
            teamPath={formatMemberTeamPaths(usageMember)}
          />
        ) : null}
      </Drawer>

      {/* Org directory sync drawer (online channel / Excel) */}
      <OrgSyncDrawer
        open={orgSyncOpen}
        onClose={() => setOrgSyncOpen(false)}
        onApplied={() => {
          void teamsQuery.refetch();
          void membersQuery.refetch();
        }}
      />

      {/* Rename modal */}
      <ModalForm<TeamRenameForm>
        title={
          renamingTeam ? `修改团队名称：${formatTeamPath(teams, renamingTeam)}` : '修改团队名称'
        }
        open={renameOpen}
        overlaySize="compact"
        modalProps={{ destroyOnHidden: true }}
        initialValues={{ name: renamingTeam?.name ?? '' }}
        loading={updateTeam.isPending}
        submitTimeout={5000}
        onOpenChange={(open) => {
          if (!open) {
            setRenameOpen(false);
            setRenamingTeam(null);
          }
        }}
        onFinish={async (values) => {
          if (!renamingTeam) return false;
          const nextName = values.name.trim();
          if (nextName === renamingTeam.name) return true;
          try {
            await updateTeam.mutateAsync({
              id: renamingTeam.id,
              body: teamToRequest(renamingTeam, { name: nextName })
            });
            message.success('团队名称已更新');
            return true;
          } catch (err) {
            message.error(teamErrorMessage(err, '修改团队名称失败'));
            return false;
          }
        }}
      >
        <ProFormText
          name="name"
          label="团队名称"
          rules={[{ required: true, whitespace: true, message: '请输入团队名称' }]}
          fieldProps={{ placeholder: '例如：平台研发组', maxLength: 64 }}
        />
      </ModalForm>

      {/* Create / edit quota modal */}
      <ModalForm<TeamForm>
        title={
          editingTeam && editingQuotaScope
            ? editingQuotaScope === 'team'
              ? `编辑团队额度：${formatTeamPath(teams, editingTeam)}`
              : `编辑成员默认额度：${formatTeamPath(teams, editingTeam)}`
            : creatingParentTeam
              ? `在「${formatTeamPath(teams, creatingParentTeam)}」下创建团队`
              : '创建一级团队'
        }
        open={editorOpen}
        key={
          editingTeam
            ? `quota-${editingTeam.id}-${editingQuotaScope}`
            : `create-${creatingParentTeam?.id ?? 'root'}`
        }
        overlaySize={editingTeam ? 'compact' : 'standard'}
        modalProps={{ destroyOnHidden: true }}
        initialValues={teamFormValues(editingTeam, creatingParentTeam)}
        loading={createTeam.isPending || updateTeam.isPending}
        submitTimeout={5000}
        submitter={{
          searchConfig: {
            submitText: editingTeam ? '保存额度' : '创建团队',
            resetText: '取消'
          }
        }}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        onFinish={handleSaveTeamEditor}
      >
        <section className="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          {!editingTeam ? (
            <>
              <ProFormTreeSelect
                name="parentTeamId"
                label="上级团队"
                extra="留空表示根团队；最大 5 层，不可选择自身或下级团队。"
                fieldProps={{
                  allowClear: true,
                  fieldNames: { label: 'label', value: 'value', children: 'children' },
                  showSearch: true,
                  style: { width: '100%' },
                  treeDefaultExpandAll: true,
                  treeNodeFilterProp: 'label',
                  placeholder: '默认为根团队',
                  notFoundContent: '暂无可选上级团队',
                  treeData: parentOptions
                }}
              />
              <ProFormText
                name="name"
                label="团队名称"
                rules={[{ required: true, whitespace: true, message: '请输入团队名称' }]}
                fieldProps={{ placeholder: '例如：平台研发组', maxLength: 64 }}
              />
            </>
          ) : null}
          {!editingTeam || editingQuotaScope === 'team' ? (
            <>
              <ProFormDigit
                name="monthlyTokenLimit"
                label="团队 Tokens"
                extra="0 表示无上限；限制团队整体月度消耗。"
                min={0}
                fieldProps={{
                  precision: 0,
                  step: 10000,
                  suffix: 'Tokens',
                  style: { width: '100%' }
                }}
              />
              <ProFormDigit
                name="monthlyCostLimitYuan"
                label="团队费用"
                extra="按人民币元填写，0 表示无上限。"
                min={0}
                fieldProps={{
                  precision: 2,
                  step: 100,
                  suffix: '元',
                  style: { width: '100%' }
                }}
              />
            </>
          ) : null}
          {!editingTeam || editingQuotaScope === 'member' ? (
            <>
              <ProFormDigit
                name="memberMonthlyTokenLimit"
                label="成员 Tokens"
                extra="0 表示未设置（继承上一层，最终回落全员标准额度）；保存后会同步到下级成员。"
                min={0}
                fieldProps={{
                  precision: 0,
                  step: 10000,
                  suffix: 'Tokens',
                  style: { width: '100%' }
                }}
              />
              <ProFormDigit
                name="memberMonthlyCostLimitYuan"
                label="成员费用"
                extra="按人民币元填写，0 表示未设置（继承上一层）。"
                min={0}
                fieldProps={{
                  precision: 2,
                  step: 10,
                  suffix: '元',
                  style: { width: '100%' }
                }}
              />
            </>
          ) : null}
        </section>
        {editingQuotaScope === 'member' || !editingTeam ? (
          <Alert
            showIcon
            type="info"
            title="成员默认额度保存后会刷新下级有效额度"
            description="若之后单独保存用户个性化额度策略，则该成员额度以最后更新为准。"
          />
        ) : (
          <Alert
            showIcon
            type="info"
            title="团队额度限制本团队整体月度消耗"
            description="0 表示无上限；子团队用量会沿祖先链累计，并受上层团队总控约束。"
          />
        )}
      </ModalForm>

      {/* Transfer member modal */}
      <ModalForm<TransferMemberForm>
        title={transferringMember ? `设置主部门：${transferringMember.displayName}` : '设置主部门'}
        open={Boolean(transferringMember)}
        key={transferringMember ? `transfer-${transferringMember.id}` : 'transfer'}
        overlaySize="compact"
        modalProps={{ destroyOnHidden: true }}
        initialValues={
          transferringMember
            ? {
                teamId: transferringMember.primaryTeamId || transferringMember.teamIds[0],
                quotaMode: 'inherit' as MemberQuotaMode,
                tokenLimit: transferringMember.quotaTokenLimit || undefined,
                costLimitYuan:
                  transferringMember.quotaCostLimitYuan > 0
                    ? transferringMember.quotaCostLimitYuan
                    : undefined
              }
            : undefined
        }
        loading={moveMembers.isPending || upsertQuotaPolicy.isPending}
        submitTimeout={5000}
        submitter={{
          searchConfig: { submitText: '确认设置', resetText: '取消' }
        }}
        onOpenChange={(open) => {
          if (!open) closeTransferMember();
        }}
        onFinish={handleTransferMember}
      >
        {transferringMember ? (
          <Alert
            showIcon
            type="info"
            style={{ marginBottom: 16 }}
            title={
              transferringMember.teamIds.length > 0
                ? `当前团队：${formatMemberTeamPaths(transferringMember)}`
                : '当前无团队归属'
            }
            description="选择目标团队后，可继承该团队成员默认额度，或为该成员独立设置额度。"
          />
        ) : null}
        <ProFormTreeSelect
          name="teamId"
          label="目标团队"
          rules={[{ required: true, message: '请选择目标团队' }]}
          fieldProps={{
            fieldNames: { label: 'label', value: 'value', children: 'children' },
            showSearch: true,
            style: { width: '100%' },
            treeDefaultExpandAll: true,
            treeNodeFilterProp: 'label',
            treeNodeLabelProp: 'path',
            placeholder: '选择要转入的团队',
            notFoundContent: '暂无可选团队',
            treeData: teamSelectOptions
          }}
        />
        <ProFormRadio.Group
          name="quotaMode"
          label="额度策略"
          rules={[{ required: true, message: '请选择额度策略' }]}
          options={[
            { label: '继承目标团队成员默认额度', value: 'inherit' },
            { label: '独立编辑该成员额度', value: 'custom' }
          ]}
        />
        <ProFormDependency name={['quotaMode']}>
          {({ quotaMode }) =>
            quotaMode === 'custom' ? (
              <section className="grid grid-cols-1 gap-x-3 md:grid-cols-2">
                <ProFormDigit
                  name="tokenLimit"
                  label="成员 Tokens"
                  rules={[{ required: true, message: '请填写 Token 额度' }]}
                  extra="0 表示无上限。"
                  min={0}
                  fieldProps={{
                    precision: 0,
                    step: 10000,
                    suffix: 'Tokens',
                    style: { width: '100%' }
                  }}
                />
                <ProFormDigit
                  name="costLimitYuan"
                  label="成员费用"
                  rules={[{ required: true, message: '请填写费用额度' }]}
                  extra="按人民币元填写，0 表示无上限。"
                  min={0}
                  fieldProps={{
                    precision: 2,
                    step: 10,
                    suffix: '元',
                    style: { width: '100%' }
                  }}
                />
              </section>
            ) : null
          }
        </ProFormDependency>
      </ModalForm>

      {/* Member quota modal */}
      <ModalForm<MemberQuotaForm>
        title={
          editingQuotaMember ? `编辑成员额度：${editingQuotaMember.displayName}` : '编辑成员额度'
        }
        open={Boolean(editingQuotaMember)}
        key={editingQuotaMember ? `member-quota-${editingQuotaMember.id}` : 'member-quota'}
        overlaySize="compact"
        modalProps={{ destroyOnHidden: true }}
        initialValues={
          editingQuotaMember
            ? {
                tokenLimit: editingQuotaMember.quotaTokenLimit || 0,
                costLimitYuan:
                  editingQuotaMember.quotaCostLimitYuan > 0
                    ? editingQuotaMember.quotaCostLimitYuan
                    : 0
              }
            : undefined
        }
        loading={upsertQuotaPolicy.isPending}
        submitTimeout={5000}
        submitter={{
          searchConfig: { submitText: '保存额度', resetText: '取消' }
        }}
        onOpenChange={(open) => {
          if (!open) closeEditMemberQuota();
        }}
        onFinish={handleSaveMemberQuota}
      >
        {editingQuotaMember ? (
          <Alert
            showIcon
            type="info"
            style={{ marginBottom: 16 }}
            title={
              editingQuotaMember.teamIds.length > 0
                ? `当前团队：${formatMemberTeamPaths(editingQuotaMember)}`
                : '当前无团队归属'
            }
            description="此处设置该成员的独立额度，优先级高于团队成员默认额度与全员标准额度。填写 0 表示该维度无上限。"
          />
        ) : null}
        <section className="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <ProFormDigit
            name="tokenLimit"
            label="成员 Tokens"
            rules={[{ required: true, message: '请填写 Token 额度' }]}
            extra="0 表示无上限。"
            min={0}
            fieldProps={{
              precision: 0,
              step: 10000,
              suffix: 'Tokens',
              style: { width: '100%' }
            }}
          />
          <ProFormDigit
            name="costLimitYuan"
            label="成员费用"
            rules={[{ required: true, message: '请填写费用额度' }]}
            extra="按人民币元填写，0 表示无上限。"
            min={0}
            fieldProps={{
              precision: 2,
              step: 10,
              suffix: '元',
              style: { width: '100%' }
            }}
          />
        </section>
      </ModalForm>
    </ProPageContainer>
  );
}

function TeamContextStrip({
  team,
  teams,
  memberStats,
  updating,
  deleting,
  onRename,
  onCreateChild,
  onToggleStatus,
  onEditTeamQuota,
  onEditMemberQuota,
  onOpenModels,
  onOpenUsage,
  onDelete
}: {
  team: TeamTreeNode;
  teams: TeamGovernanceNode[];
  memberStats?: { direct: number; total: number };
  updating: boolean;
  deleting: boolean;
  onRename: () => void;
  onCreateChild: () => void;
  onToggleStatus: () => void;
  onEditTeamQuota: () => void;
  onEditMemberQuota: () => void;
  onOpenModels: () => void;
  onOpenUsage: () => void;
  onDelete: () => void;
}) {
  const teamPath = formatTeamPath(teams, team);
  const childCount = team.children?.length ?? 0;
  const deleteDisabledReason =
    childCount > 0 ? '请先处理下级团队' : team.memberCount > 0 ? '请先移出团队成员' : undefined;
  const isActive = team.status === 'active';

  return (
    <div className="tenant-teams-context-strip">
      <div className="tenant-teams-context-info">
        <div className="tenant-teams-context-title">
          <TeamOutlined className="tenant-teams-context-icon" aria-hidden />
          <Typography.Title level={5} className="tenant-teams-context-path" style={{ margin: 0 }}>
            {teamPath}
          </Typography.Title>
          <StatusTag value={team.status} />
        </div>
        <Descriptions
          size="small"
          column={{ xs: 1, sm: 2, md: 3 }}
          className="tenant-teams-context-desc"
        >
          <Descriptions.Item label="直属成员">{memberStats?.direct ?? 0} 人</Descriptions.Item>
          <Descriptions.Item label="含下级">{memberStats?.total ?? 0} 人</Descriptions.Item>
          <Descriptions.Item label="团队额度">
            <Space size={4} wrap>
              <Tag>
                Token {team.monthlyTokenLimit > 0 ? formatTokens(team.monthlyTokenLimit) : '未设置'}
              </Tag>
              <Tag>
                费用{' '}
                {team.monthlyCostLimitCents > 0 ? formatCost(team.monthlyCostLimitCents) : '未设置'}
              </Tag>
            </Space>
          </Descriptions.Item>
        </Descriptions>
      </div>
      <TableActionGroup
        className="tenant-teams-context-actions"
        size="middle"
        maxVisible={3}
        actions={[
          {
            key: 'create-child',
            label: '新增子团队',
            icon: <Plus size={14} aria-hidden />,
            primary: true,
            onClick: onCreateChild
          },
          {
            key: 'team-quota',
            label: '团队额度',
            icon: <Pencil size={14} aria-hidden />,
            onClick: onEditTeamQuota
          },
          {
            key: 'member-quota',
            label: '成员默认额度',
            icon: <Pencil size={14} aria-hidden />,
            onClick: onEditMemberQuota
          },
          {
            key: 'models',
            label: '模型',
            icon: <Brain size={14} aria-hidden />,
            onClick: onOpenModels
          },
          {
            key: 'usage',
            label: '用量',
            icon: <BarChart3 size={14} aria-hidden />,
            onClick: onOpenUsage
          },
          {
            key: 'rename',
            label: '重命名',
            icon: <Pencil size={14} aria-hidden />,
            onClick: onRename
          },
          {
            key: 'toggle-status',
            label: isActive ? '停用' : '启用',
            icon: isActive ? (
              <ToggleRight size={14} aria-hidden />
            ) : (
              <ToggleLeft size={14} aria-hidden />
            ),
            loading: updating,
            onClick: onToggleStatus
          },
          {
            key: 'delete',
            label: '删除',
            icon: <Trash2 size={14} aria-hidden />,
            danger: true,
            disabled: Boolean(deleteDisabledReason),
            disabledReason: deleteDisabledReason,
            loading: deleting,
            confirm: {
              title: `删除团队「${team.name}」？`,
              okText: '确认删除',
              subject: teamPath,
              impact: '仅可删除无下级团队且无成员的团队。',
              recoverability: '删除后不可恢复。',
              auditNote: '系统会记录团队删除操作。',
              tone: 'danger'
            },
            onClick: onDelete
          }
        ]}
      />
    </div>
  );
}

function HelpButton() {
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      arrow={{ pointAtCenter: true }}
      rootClassName="tenant-team-help-popover-root"
      content={
        <div className="tenant-team-help-popover">
          <ul className="tenant-team-help-list">
            <li>上方查询为全局成员搜索，不限左侧选中团队。</li>
            <li>左侧组织树用于导航与团队操作；选中后右侧展示该团队信息与成员。</li>
            <li>未搜索时成员列表默认含下级，可切换为「仅直属」。</li>
            <li>「未分配」节点展示尚未归属任何团队的成员。</li>
            <li>成员额度沿上级继承；独立额度优先于团队默认额度。</li>
          </ul>
        </div>
      }
    >
      <Button
        type="text"
        size="small"
        className="tenant-team-help-trigger"
        aria-label="查看使用说明"
        icon={<CircleHelp size={16} strokeWidth={2.1} aria-hidden />}
      />
    </Popover>
  );
}

function MemberNameCell({ member }: { member: MemberGovernanceItem }) {
  return (
    <span className="tenant-org-member-name-cell">
      <UserOutlined className="tenant-team-table-icon tenant-org-member-icon" aria-hidden />
      <span className="tenant-org-member-text">
        <span className="tenant-team-node-name">{member.displayName}</span>
        <CopyableText
          value={member.email}
          type="secondary"
          className="tenant-team-member-email"
          ellipsis
        />
      </span>
    </span>
  );
}

function QuotaTagsCell({ tokenValue, costCents }: { tokenValue: number; costCents: number }) {
  return (
    <span className="tenant-team-quota-tags">
      <Tag className="tenant-team-quota-tag">
        Token {tokenValue > 0 ? formatTokens(tokenValue) : '未设置'}
      </Tag>
      <Tag className="tenant-team-quota-tag">
        费用 {costCents > 0 ? formatCost(costCents) : '未设置'}
      </Tag>
    </span>
  );
}

function MemberRowActions({
  member,
  parentTeamId,
  onTransfer,
  onEditQuota
}: {
  member: MemberGovernanceItem;
  parentTeamId: string | null;
  onTransfer: () => void;
  onEditQuota: () => void;
}) {
  const { message } = App.useApp();
  const removeMember = useRemoveTeamMember();

  const handleRemove = async () => {
    if (!parentTeamId) return;
    try {
      await removeMember.mutateAsync({ teamId: parentTeamId, userId: member.id });
      message.success(`已将 ${member.displayName} 移出团队`);
    } catch (err) {
      message.error(teamMembersErrorMessage(err, '移出团队失败，请稍后重试'));
    }
  };

  const actions: TableActionItem[] = [
    {
      key: 'quota',
      label: '额度',
      ariaLabel: `编辑成员 ${member.displayName} 额度`,
      icon: <Pencil size={14} aria-hidden />,
      onClick: onEditQuota
    },
    {
      key: 'transfer',
      label: '设置主部门',
      ariaLabel: `设置成员 ${member.displayName} 的主部门`,
      icon: <ArrowRightLeft size={14} aria-hidden />,
      onClick: onTransfer
    }
  ];

  if (parentTeamId) {
    actions.push({
      key: 'remove',
      label: '移出',
      ariaLabel: `将 ${member.displayName} 移出团队`,
      danger: true,
      loading: removeMember.isPending,
      confirm: {
        title: `将「${member.displayName}」移出团队？`,
        okText: '确认移出',
        cancelText: '取消',
        subject: member.displayName,
        impact: ['成员会失去当前团队模型池与团队默认额度。', '不会删除成员账号。'],
        recoverability: '可通过「设置主部门」或重新加入团队恢复。',
        auditNote: '系统会记录团队成员变更。',
        tone: 'danger'
      },
      onClick: () => void handleRemove()
    });
  }

  return (
    <TableActionGroup
      className="tenant-team-node-actions"
      actions={actions}
      maxVisible={actions.length}
      size="small"
    />
  );
}

function MemberUsageDrawerPanel({
  member,
  teamPath
}: {
  member: MemberGovernanceItem;
  teamPath: string;
}) {
  const memberScope = useMemo(() => ({ userId: member.id }), [member.id]);
  const usageInsight = useUsageInsightControls(
    'tokens',
    MEMBER_USAGE_INSIGHT_SECTIONS,
    'billing',
    memberScope
  );
  const usageQuery = useTenantUsage(usageInsight.queryParams, {
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(member.id)
  });
  const usageInsightTrend = useMemo(
    () =>
      normalizeUsageInsightTrend(
        usageQuery.data?.trend,
        usageInsight.period,
        usageInsight.anchorDate,
        usageQuery.data?.billingPeriod
      ),
    [
      usageInsight.anchorDate,
      usageInsight.period,
      usageQuery.data?.billingPeriod,
      usageQuery.data?.trend
    ]
  );
  const usageInsightSummary = useMemo(
    () => usageTotalsToInsightSummary(usageQuery.data?.totals, usageInsightTrend),
    [usageInsightTrend, usageQuery.data?.totals]
  );

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <ProDescriptions
        size="small"
        column={{ xs: 1, sm: 2 }}
        columns={[
          {
            title: '所属团队',
            key: 'team',
            render: () => teamPath || '当前无团队归属'
          },
          {
            title: '统计周期',
            key: 'month',
            render: () => formatBillingPeriodRange(usageQuery.data?.billingPeriod)
          }
        ]}
      />
      <UsageInsightBoard
        subject={{
          scope: 'member',
          type: 'member',
          id: member.id,
          name: member.displayName,
          path: teamPath || '未加入团队',
          detail: formatBillingPeriodRange(usageQuery.data?.billingPeriod)
        }}
        summary={usageInsightSummary}
        metricLayout="stacked"
        trend={usageInsightTrend}
        billingPeriod={usageQuery.data?.billingPeriod}
        activeMetric={usageInsight.activeMetric}
        onMetricChange={usageInsight.setActiveMetric}
        period={usageInsight.period}
        anchorDate={usageInsight.anchorDate}
        onPeriodChange={usageInsight.setPeriod}
        onAnchorDateChange={usageInsight.setAnchorDate}
        isLoading={usageQuery.isLoading && !usageQuery.data}
        error={usageQuery.error ?? null}
        onRetry={() => void usageQuery.refetch()}
        chartType="bar"
        modelBreakdown={usageQuery.data?.byModel ?? []}
        modelBreakdownLoading={usageQuery.isLoading && !usageQuery.data}
        modelBreakdownError={usageQuery.error ?? null}
        onModelBreakdownRetry={() => void usageQuery.refetch()}
      />
    </Space>
  );
}

// --- Helpers ---

function renderTeamDrawerPanel(teamId: string, panel: TeamDrawerPanel) {
  switch (panel) {
    case 'usage':
      return <TeamUsagePanel teamId={teamId} />;
    case 'models':
    default:
      return <TeamModelsPanel teamId={teamId} />;
  }
}

function formatTeamPath(teams: TeamGovernanceNode[], team: TeamGovernanceNode): string {
  const ancestors = teamAncestors(teams, team.id);
  const path = [...ancestors].reverse().map((item) => item.name);
  path.push(team.name);
  return path.join(' / ');
}

function centsToYuan(value: number): number {
  return Number((value / 100).toFixed(2));
}

function yuanToCents(value: number | undefined): number {
  return Math.round(Number(value ?? 0) * 100);
}

function teamErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : '';
  const messages: Record<string, string> = {
    'team name is required': '请填写团队名称',
    'team name already exists under the same parent': '同一上级团队下已存在同名团队',
    'create team failed': '团队创建失败，请检查名称是否重复后重试',
    'update team failed': '团队保存失败，请检查名称是否重复后重试',
    'team tree schema migration required': '团队树数据结构尚未更新，请先执行数据库迁移',
    'team quota schema migration required': '团队额度数据结构尚未更新，请先执行数据库迁移'
  };
  return messages[raw] ?? (raw || fallback);
}

function teamMembersErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : '';
  const messages: Record<string, string> = {
    'remove team member failed': '移出成员失败，请确认成员仍属于当前团队后重试。',
    'team member not found': '该成员已不在当前团队。',
    'move members failed': '设置主部门失败，请确认目标团队可用后重试。',
    'permission denied': '当前账号没有额度管理权限，请联系租户管理员。',
    'quota policy upsert failed': '成员额度保存失败，请稍后重试。'
  };
  return messages[raw] ?? (raw || fallback);
}

function teamFormValues(
  editingTeam: TeamGovernanceNode | null,
  creatingParentTeam: TeamGovernanceNode | null
): TeamForm {
  if (!editingTeam) {
    return {
      name: '',
      parentTeamId: creatingParentTeam?.id,
      monthlyTokenLimit: 0,
      monthlyCostLimitYuan: 0,
      memberMonthlyTokenLimit: 0,
      memberMonthlyCostLimitYuan: 0
    };
  }
  return {
    name: editingTeam.name,
    parentTeamId: editingTeam.parentTeamId ?? undefined,
    monthlyTokenLimit: editingTeam.monthlyTokenLimit,
    monthlyCostLimitYuan: centsToYuan(editingTeam.monthlyCostLimitCents),
    memberMonthlyTokenLimit: editingTeam.memberMonthlyTokenLimit,
    memberMonthlyCostLimitYuan: centsToYuan(editingTeam.memberMonthlyCostLimitCents)
  };
}

function teamCreateFormToRequest(values: TeamForm): TeamRequest {
  return {
    name: values.name.trim(),
    status: 'active',
    parentTeamId: values.parentTeamId ?? '',
    monthlyTokenLimit: values.monthlyTokenLimit,
    monthlyCostLimitCents: yuanToCents(values.monthlyCostLimitYuan),
    memberMonthlyTokenLimit: values.memberMonthlyTokenLimit,
    memberMonthlyCostLimitCents: yuanToCents(values.memberMonthlyCostLimitYuan)
  };
}

function teamQuotaFormToRequest(
  values: TeamForm,
  editingTeam: TeamGovernanceNode,
  scope: QuotaEditScope
): TeamRequest {
  const body = teamToRequest(editingTeam);
  if (scope === 'team') {
    const monthlyCostLimitCents = yuanToCents(values.monthlyCostLimitYuan);
    if (editingTeam.monthlyTokenLimit !== values.monthlyTokenLimit) {
      body.monthlyTokenLimit = values.monthlyTokenLimit;
    }
    if (editingTeam.monthlyCostLimitCents !== monthlyCostLimitCents) {
      body.monthlyCostLimitCents = monthlyCostLimitCents;
    }
    return body;
  }
  const memberMonthlyCostLimitCents = yuanToCents(values.memberMonthlyCostLimitYuan);
  if (editingTeam.memberMonthlyTokenLimit !== values.memberMonthlyTokenLimit) {
    body.memberMonthlyTokenLimit = values.memberMonthlyTokenLimit;
  }
  if (editingTeam.memberMonthlyCostLimitCents !== memberMonthlyCostLimitCents) {
    body.memberMonthlyCostLimitCents = memberMonthlyCostLimitCents;
  }
  return body;
}

function teamToRequest(
  team: TeamGovernanceNode,
  overrides: Partial<TeamRequest> = {}
): TeamRequest {
  return {
    name: team.name,
    status: team.status,
    ...overrides
  };
}

function findTeamNode(nodes: TeamTreeNode[], teamId: string): TeamTreeNode | null {
  for (const node of nodes) {
    if (node.id === teamId) return node;
    const nested = findTeamNode(node.children ?? [], teamId);
    if (nested) return nested;
  }
  return null;
}

/** Keep matching nodes and ancestors so the org path stays readable while searching. */
function filterTeamTreeByName(nodes: TeamTreeNode[], rawQuery: string): TeamTreeNode[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return nodes;

  const filterNode = (node: TeamTreeNode): TeamTreeNode | null => {
    const children = (node.children ?? [])
      .map(filterNode)
      .filter((child): child is TeamTreeNode => child !== null);
    const selfMatch = node.name.toLowerCase().includes(query);
    if (!selfMatch && children.length === 0) return null;
    return {
      ...node,
      children: children.length > 0 ? children : undefined
    };
  };

  return nodes.map(filterNode).filter((node): node is TeamTreeNode => node !== null);
}

function collectExpandableTeamKeys(nodes: TeamTreeNode[]): Key[] {
  const keys: Key[] = [];
  const walk = (list: TeamTreeNode[]) => {
    for (const node of list) {
      if ((node.children?.length ?? 0) > 0) {
        keys.push(node.id);
        walk(node.children ?? []);
      }
    }
  };
  walk(nodes);
  return keys;
}

function teamTreeToSidebarNodes(
  nodes: TeamTreeNode[],
  directMemberCount: (teamId: string) => number
): DataNode[] {
  return nodes.map((node) => {
    const childCount = node.children?.length ?? 0;
    const members = directMemberCount(node.id);
    return {
      key: node.id,
      icon: <TeamOutlined aria-hidden />,
      title: (
        <span className="tenant-teams-tree-node-title">
          <span className="tenant-teams-tree-node-name">{node.name}</span>
          <Typography.Text type="secondary" className="tenant-teams-tree-node-meta">
            {childCount > 0 ? `${childCount} 下级` : null}
            {childCount > 0 && members > 0 ? ' · ' : null}
            {members > 0 ? `${members} 人` : null}
          </Typography.Text>
        </span>
      ),
      children:
        childCount > 0 ? teamTreeToSidebarNodes(node.children ?? [], directMemberCount) : undefined
    };
  });
}

function mergeExpandedKeys(keys: Key[], ...nextKeys: Array<Key | null | undefined>): Key[] {
  const merged = new Set(keys.map((k) => String(k)));
  for (const key of nextKeys) {
    if (key === undefined || key === null || key === '') continue;
    merged.add(String(key));
  }
  return [...merged];
}

function hasQuery(filters: MemberQueryFilters): boolean {
  return Boolean(filters.email || filters.username || filters.tags.length > 0);
}

function normalizeMemberQuery(values: MemberQueryForm): MemberQueryFilters {
  return {
    email: values.email?.trim() ?? '',
    username: values.username?.trim() ?? '',
    tags: parseTagFilters(values.tags)
  };
}

function parseTagFilters(raw?: string): string[] {
  if (!raw?.trim()) return [];
  return [
    ...new Set(
      raw
        .split(/[,，]/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    )
  ];
}

function includesIgnoreCase(haystack: string | undefined, needle: string): boolean {
  if (!needle) return true;
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase());
}

function memberMatchesQuery(member: MemberGovernanceItem, filters: MemberQueryFilters): boolean {
  if (filters.email && !includesIgnoreCase(member.email, filters.email)) return false;
  if (
    filters.username &&
    !includesIgnoreCase(member.displayName, filters.username) &&
    !includesIgnoreCase(member.email, filters.username)
  ) {
    return false;
  }
  if (filters.tags.length > 0) {
    const memberTags = (member.tags ?? []).map((tag) => tag.toLowerCase());
    if (!filters.tags.every((tag) => memberTags.some((item) => item.includes(tag)))) {
      return false;
    }
  }
  return true;
}
