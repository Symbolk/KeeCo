import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { MemberAccountId } from './MemberAccountId';
import { useCan, useCurrentUser } from '@keeco/shared/auth';
import { EnterpriseInviteDialog } from '@keeco/plugins/connections/client/EnterpriseInviteDialog';
import {
  App,
  Button,
  ConfirmActionButton,
  Alert,
  Table,
  Form,
  type TableColumnsType,
  ListItemButton,
  Grid,
  Input,
  RoleTag,
  Space,
  Select
} from '@keeco/components/basic';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { Fragment, useContext, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import { ManagementList } from '@keeco/components/advanced/ManagementList';
import { tableShowSizeChanger } from '@keeco/components/advanced/DataTable';
import { ProPageContainer } from '@keeco/components/advanced';
import { type TeamGovernanceNode, type UserDTO } from '@keeco/shared/api';
import { formatFullDateTime, formatTeamPath } from '@keeco/shared/domain';
import {
  useMoveTeamMembers,
  useRestoreUser,
  useSuspendUser,
  useTeams,
  useRoleGovernance,
  useUpdateUserRoles,
  useUsersTable
} from '@keeco/shared/hooks';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import './UserManagementPage.css';
import { rebaseAdminHref, tenantRoute, useAdminRouteQuery } from '../../routing';

type UserStatusFilter = 'all' | UserDTO['status'];

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function memberDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return {
    list: `${month}-${day} ${hours}:${minutes}`,
    detail: `${date.getFullYear()}-${month}-${day} ${hours}:${minutes}`,
    title: formatFullDateTime(value)
  };
}

function lastLogin(value: UserDTO['lastLoginAt'], variant: 'list' | 'detail' = 'list') {
  if (value === null) return { label: '尚未登录' };
  if (!value) return { label: '未提供' };
  const formatted = memberDate(value);
  if (!formatted) return { label: '未提供' };
  return {
    label: variant === 'list' ? formatted.list : formatted.detail,
    title: formatted.title
  };
}

function joinedLabel(value: UserDTO['joinedAt']) {
  if (!value) return '未提供';
  const formatted = memberDate(value);
  if (!formatted) return '未提供';
  return <span title={formatted.title}>{formatted.detail}</span>;
}

function memberStatusLabel(status: UserDTO['status']) {
  return userStatusOptions.find((option) => option.value === status)?.label ?? status;
}

function roleText(roles: UserDTO['roles']) {
  if (!roles?.length) return '未分配';
  return roles.map((role, index) => (
    <Fragment key={role}>
      {index > 0 && '、'}
      <RoleTag value={role} plain />
    </Fragment>
  ));
}

function LoginTime({ value }: { value: UserDTO['lastLoginAt'] }) {
  const shown = lastLogin(value);
  return shown.title ? <span title={shown.title}>{shown.label}</span> : <>{shown.label}</>;
}

const userStatusOptions: Array<{ value: UserStatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'invited', label: '邀请中' },
  { value: 'suspended', label: '已停用' },
  { value: 'archived', label: '已归档' }
];

export default function UserManagementPage() {
  const screens = Grid.useBreakpoint();
  const narrow = screens.md === false;
  const enterpriseName = useContext(ManagementToolbarContext)?.name;
  const canManage = useCan('user.create');

  const { tid: tenantId } = useAdminRouteQuery();
  const [params, setParams] = useSearchParams();
  const search = params.get('users_q') ?? '';
  const status =
    userStatusOptions.find((option) => option.value === params.get('users_status'))?.value ?? 'all';
  const page = Math.max(1, Number.parseInt(params.get('users_page') ?? '1', 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number.parseInt(params.get('users_pageSize') ?? '20', 10) || 20)
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const usersQuery = useUsersTable({
    search,
    status: status === 'all' ? undefined : status,
    page,
    pageSize
  });
  const teamsQuery = useTeams();
  const denied = usersQuery.error?.status === 401 || usersQuery.error?.status === 403;
  const users = denied ? [] : (usersQuery.data?.data ?? []);
  const selected = users.find((user) => user.id === selectedId);
  const teams = teamsQuery.data ?? [];
  const total = denied ? 0 : (usersQuery.data?.pagination?.total ?? users.length);
  const updateQuery = (values: Record<string, string>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [name, value] of Object.entries(values)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      { replace: true }
    );
  const columns: TableColumnsType<UserDTO> = [
    {
      title: '成员',
      key: 'member',
      render: (_, user) => (
        <div className="keeco-member-cell">
          <span>{user.displayName}</span>
          <span>{user.email}</span>
        </div>
      )
    },
    {
      title: '团队',
      key: 'team',
      render: (_: unknown, user: UserDTO) => teamPathForUser(user, teams)
    },
    {
      title: '企业角色',
      key: 'roles',
      render: (_: unknown, user: UserDTO) => roleText(user.roles)
    },
    {
      title: '成员状态',
      key: 'status',
      render: (_: unknown, user: UserDTO) => memberStatusLabel(user.status)
    },
    {
      title: '最近登录',
      dataIndex: 'lastLoginAt',
      render: (value: UserDTO['lastLoginAt']) => <LoginTime value={value} />
    }
  ];
  if (selected)
    return (
      <UserDetailPage
        key={selected.id}
        user={selected}
        teams={teams}
        canManage={canManage}
        onUpdated={() => void usersQuery.refetch()}
        onClose={() => setSelectedId(undefined)}
      />
    );
  const refresh = (
    <Button
      type="link"
      loading={usersQuery.isFetching}
      onClick={() => {
        void usersQuery.refetch();
        void teamsQuery.refetch();
      }}
    >
      刷新
    </Button>
  );
  return (
    <ProPageContainer surface="admin" className="tenant-access-list-page">
      <div className="tenant-access-list-content">
        {narrow && enterpriseName ? <p className="keeco-member-context">{enterpriseName}</p> : null}
        <PageHeader
          title="用户管理"
          actions={
            <>
              {!narrow && refresh}
              {canManage && (
                <Button type="primary" onClick={() => setCreateOpen(true)}>
                  邀请成员
                </Button>
              )}
            </>
          }
        />
        <Form
          key={search + '|' + status}
          layout="vertical"
          className="keeco-member-filter"
          initialValues={{ search, status }}
          onFinish={(values: { search?: string; status: UserStatusFilter }) =>
            updateQuery({
              users_q: values.search?.trim() ?? '',
              users_status: values.status === 'all' ? '' : values.status,
              users_page: ''
            })
          }
        >
          <Form.Item name="search" label="查找成员">
            <Input placeholder="姓名或邮箱" allowClear />
          </Form.Item>
          <Form.Item name="status" label="成员状态">
            <Select options={userStatusOptions} />
          </Form.Item>
          <Form.Item className="keeco-member-filter-actions">
            <Space>
              {narrow && refresh}
              <Button variant="outlined" htmlType="submit">
                查询
              </Button>
            </Space>
          </Form.Item>
        </Form>
        {usersQuery.error && (
          <Alert
            type="error"
            showIcon
            title="用户列表加载失败"
            action={
              <Button type="text" onClick={() => void usersQuery.refetch()}>
                重试
              </Button>
            }
          />
        )}
        {(!usersQuery.error || users.length > 0) &&
          (narrow ? (
            <MemberRecords
              users={users}
              teams={teams}
              loading={usersQuery.isLoading}
              empty={search || status !== 'all' ? '没有匹配的成员' : '暂无成员'}
              page={page}
              pageSize={pageSize}
              total={total}
              onOpen={setSelectedId}
              onPage={(next) => updateQuery({ users_page: next === 1 ? '' : String(next) })}
            />
          ) : (
            <ManagementList>
              <Table<UserDTO>
                rowKey="id"
                columns={columns}
                size="small"
                dataSource={users}
                loading={usersQuery.isLoading}
                onRow={(user) => ({ onClick: () => setSelectedId(user.id) })}
                rowClassName="admin-row-clickable"
                locale={{ emptyText: search || status !== 'all' ? '没有匹配的成员' : '暂无成员' }}
                pagination={{
                  current: page,
                  pageSize,
                  total,
                  showSizeChanger: tableShowSizeChanger(true),
                  showTotal: (n) => '共 ' + n + ' 条',
                  onChange: (next, size) =>
                    updateQuery({
                      users_page: next === 1 ? '' : String(next),
                      users_pageSize: size === 20 ? '' : String(size)
                    })
                }}
              />
            </ManagementList>
          ))}
        <EnterpriseInviteDialog
          key={tenantId || 'current'}
          open={createOpen}
          onCancel={() => setCreateOpen(false)}
        />
      </div>
    </ProPageContainer>
  );
}

function UserDetailPage({
  user,
  canManage,
  onUpdated,
  teams,
  onClose
}: {
  user: UserDTO;
  canManage: boolean;
  onUpdated: () => void;
  teams: TeamGovernanceNode[];
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const operator = useCurrentUser();

  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { tid } = useAdminRouteQuery();
  const [roleDraft, setRoleDraft] = useState<UserDTO['roles']>();
  const canAssign = useCan('team.manage');
  const [newTeam, setNewTeam] = useState<string>();
  const assign = useMoveTeamMembers();
  const assignTeam = async () => {
    if (!newTeam) return;
    try {
      await assign.mutateAsync({ teamId: newTeam, body: { userIds: [user.id] } });
      setNewTeam(undefined);
      onUpdated();
      message.success('团队已分配');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '分配团队失败');
    }
  };
  const [accountRefresh, setAccountRefresh] = useState(0);
  const [securityOpen, setSecurityOpen] = useState(false);
  const refreshDetail = () => {
    setAccountRefresh((value) => value + 1);
    onUpdated();
  };

  const roleCatalog = useRoleGovernance({ enabled: !!roleDraft && canManage });
  const updateRoles = useUpdateUserRoles();
  const saveRoles = async () => {
    if (!user || !roleDraft) return;
    try {
      await updateRoles.mutateAsync({ id: user.id, body: { roles: roleDraft } });
      setRoleDraft(undefined);
      onUpdated();
      message.success('企业角色已保存');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '角色保存失败');
    }
  };
  const canSuspend = useCan('user.suspend');
  const suspendUser = useSuspendUser();
  const restoreUser = useRestoreUser();
  const memberStatus = user.status;
  const statusAction = {
    active: {
      label: '停用成员',
      detail: '该成员将失去本企业资源的访问权限，其个人账号和个人资源保留。'
    },
    suspended: { label: '恢复成员', detail: '该成员将恢复对本企业资源的访问。' },
    invited: {
      label: '批准加入',
      detail: '该成员将以当前企业角色加入，并获得该角色及所在团队授予的权限。'
    },
    archived: null
  }[memberStatus];
  const canChangeStatus = canSuspend && operator?.id !== user.id && statusAction;
  const recentLogin = lastLogin(user.lastLoginAt, 'detail');
  const changeMemberStatus = async () => {
    if (!user) return;
    const change = memberStatus === 'active' ? suspendUser : restoreUser;
    await change.mutateAsync(user.id);
    onClose();
    onUpdated();
  };
  return (
    <ProPageContainer surface="admin" className="tenant-access-list-page">
      <div className="tenant-access-list-content">
        <PageHeader
          title={user.displayName}
          actions={
            <>
              <Button type="link" onClick={refreshDetail}>
                刷新
              </Button>
              <Button type="link" onClick={onClose}>
                返回用户列表
              </Button>
              {canManage && operator?.id !== user.id && !roleDraft && (
                <Button type="primary" onClick={() => setRoleDraft(user.roles ?? [])}>
                  修改企业角色
                </Button>
              )}
            </>
          }
        />
        <dl className="keeco-member-properties">
          <MemberProperty label="账号 ID" account>
            {canManage ? (
              <MemberAccountId
                userId={user.id}
                blockedIds={[user.id, user.email, user.tenantId]}
                refreshKey={accountRefresh}
              />
            ) : (
              '无读取权限'
            )}
          </MemberProperty>
          <MemberProperty label="邮箱">{user.email}</MemberProperty>
          <MemberProperty label="成员状态">{memberStatusLabel(memberStatus)}</MemberProperty>
          <MemberProperty label="团队">
            {canAssign &&
            user.status === 'active' &&
            !user.teamId &&
            teams.some((team) => team.status === 'active') ? (
              <Space wrap>
                <Select
                  aria-label="分配团队"
                  placeholder="选择团队"
                  showSearch={{ optionFilterProp: 'label' }}
                  value={newTeam}
                  onChange={setNewTeam}
                  disabled={assign.isPending}
                  options={teams
                    .filter((team) => team.status === 'active')
                    .map((team) => ({
                      value: team.id,
                      label: formatTeamPath(teams, team.id, team.name)
                    }))}
                />
                <Button
                  onClick={() => void assignTeam()}
                  disabled={!newTeam}
                  loading={assign.isPending}
                >
                  分配团队
                </Button>
              </Space>
            ) : (
              teamPathForUser(user, teams)
            )}
          </MemberProperty>
          <MemberProperty label="企业角色">
            <Space wrap>
              {!roleDraft && roleText(user.roles)}
              {roleDraft && (
                <>
                  <Select
                    mode="multiple"
                    aria-label="企业角色"
                    className="keeco-member-roles"
                    value={roleDraft}
                    loading={roleCatalog.isLoading}
                    disabled={updateRoles.isPending}
                    options={(roleCatalog.data?.roles ?? [])
                      .filter((r) => r.code !== 'system_admin' || user.roles?.includes(r.code))
                      .map((r) => ({ value: r.code, label: r.name }))}
                    onChange={setRoleDraft}
                  />
                  {roleCatalog.error && (
                    <Button type="link" onClick={() => void roleCatalog.refetch()}>
                      角色读取失败，重试
                    </Button>
                  )}
                  <Button
                    type="text"
                    disabled={updateRoles.isPending}
                    onClick={() => setRoleDraft(undefined)}
                  >
                    取消
                  </Button>
                  <Button
                    type="primary"
                    disabled={!roleCatalog.data || !roleDraft.length}
                    loading={updateRoles.isPending}
                    onClick={() => void saveRoles()}
                  >
                    保存角色
                  </Button>
                </>
              )}
            </Space>
          </MemberProperty>
          <MemberProperty label="加入时间">{joinedLabel(user.joinedAt)}</MemberProperty>
          <MemberProperty label="最近登录">
            {recentLogin.title ? (
              <span title={recentLogin.title}>{recentLogin.label}</span>
            ) : (
              recentLogin.label
            )}
          </MemberProperty>
        </dl>
        <hr className="keeco-member-divider" />
        <h2 className="keeco-member-section">相关记录</h2>
        <div className="keeco-member-actions">
          <Button
            type="link"
            onClick={() =>
              navigate(
                rebaseAdminHref(
                  tenantRoute(tid, 'login-events', {
                    logins_member: user.id,
                    logins_member_label: user.email
                  }),
                  pathname
                )
              )
            }
          >
            登录记录
          </Button>
          <Button
            type="link"
            onClick={() =>
              navigate(
                rebaseAdminHref(
                  gatewayRequestTracesPath(tid, { q: user.email || user.id }),
                  pathname
                )
              )
            }
          >
            查看模型调用
          </Button>
        </div>
        <hr className="keeco-member-divider" />
        <h2 className="keeco-member-section">成员管理</h2>
        <div className="keeco-member-actions">
          {canChangeStatus && (
            <ConfirmActionButton
              danger={memberStatus === 'active'}
              confirmTitle={`${statusAction.label}？`}
              confirmContent={statusAction.detail}
              onConfirm={changeMemberStatus}
            >
              {statusAction.label}
            </ConfirmActionButton>
          )}
          <Button
            type="link"
            aria-expanded={securityOpen}
            onClick={() => setSecurityOpen((open) => !open)}
          >
            登录安全操作
          </Button>
        </div>
        {securityOpen && (
          <dl className="keeco-member-properties" aria-label="登录安全">
            <MemberProperty label="首次登录改密">
              {user.passwordResetRequired === undefined
                ? '未提供'
                : user.passwordResetRequired
                  ? '需要'
                  : '不需要'}
            </MemberProperty>
            <MemberProperty label="登录错误次数">
              {user.loginFailureCount ?? '未提供'}
            </MemberProperty>
            <MemberProperty label="密码重置">暂不可用，统一账号密码由账号本人管理。</MemberProperty>
            <MemberProperty label="清除登录错误次数">暂不可用</MemberProperty>
          </dl>
        )}
      </div>
    </ProPageContainer>
  );
}

function MemberProperty({
  label,
  account = false,
  children
}: {
  label: string;
  account?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={account ? 'keeco-member-property keeco-member-account' : 'keeco-member-property'}
    >
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function teamPathForUser(user: UserDTO, teams: Parameters<typeof formatTeamPath>[0]) {
  if (user.teamPath) return user.teamPath;
  if (!user.teamId) return '未分配';
  return formatTeamPath(teams, user.teamId, user.teamName || '团队名称未提供') || '未分配';
}

function MemberRecords({
  users,
  teams,
  loading,
  empty,
  page,
  pageSize,
  total,
  onOpen,
  onPage
}: {
  users: UserDTO[];
  teams: Parameters<typeof formatTeamPath>[0];
  loading: boolean;
  empty: string;
  page: number;
  pageSize: number;
  total: number;
  onOpen: (id: string) => void;
  onPage: (page: number) => void;
}) {
  return (
    <div className="keeco-member-narrow">
      {loading ? (
        <ContentState busy title={'正在加载成员'} />
      ) : users.length ? (
        <ul className="keeco-member-records" aria-label="成员记录">
          {users.map((user) => {
            const login = lastLogin(user.lastLoginAt);
            return (
              <li key={user.id}>
                <ListItemButton
                  variant="navigation"
                  className="keeco-member-record"
                  aria-label={user.displayName}
                  onClick={() => onOpen(user.id)}
                >
                  <span>{user.displayName}</span>
                  <span>{user.email}</span>
                  <span>团队：{teamPathForUser(user, teams)}</span>
                  <span>企业角色：{roleText(user.roles)}</span>
                  <span>成员状态：{memberStatusLabel(user.status)}</span>
                  <span title={login.title}>最近登录：{login.label}</span>
                </ListItemButton>
              </li>
            );
          })}
        </ul>
      ) : (
        <StatusNotice as="p" tone="neutral" role="status">
          {empty}
        </StatusNotice>
      )}
      <nav className="keeco-member-pagination" aria-label="成员分页">
        <span>共 {total} 条</span>
        <Button type="link" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          上一页
        </Button>
        <Button type="link" disabled={page * pageSize >= total} onClick={() => onPage(page + 1)}>
          下一页
        </Button>
      </nav>
    </div>
  );
}
