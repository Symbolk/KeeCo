import { PrimaryActionButton } from '@keeco/components/basic';
import { copyTextToClipboard } from '@keeco/components/basic';
import {
  App,
  Button,
  CopyableText,
  Descriptions,
  Drawer,
  FieldActions,
  Grid,
  Input,
  Modal,
  RoleTag,
  Space,
  StatusTag,
  Tag,
  Typography
} from '@keeco/components/basic';
import { type ProColumns, type ProFormInstance } from '@keeco/components/advanced/ProControls';
import { Activity, Plus, ShieldCheck } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataProTable, ProPageContainer } from '@keeco/components/advanced';
import { TableActionGroup, useRemoteTableState } from '@keeco/components';
import { apiCommand, type MemberDeliveryResponse, type UserDTO } from '@keeco/shared/api';
import { formatFullDateTime, formatTeamPath } from '@keeco/shared/domain';
import {
  useClearUserLoginFailures,
  useResetUserPassword,
  useRestoreUser,
  useSuspendUser,
  useTeams,
  useUserDelivery,
  useUsersTable
} from '@keeco/shared/hooks';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import './UserManagementPage.css';
import { useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

type UserStatusFilter = 'all' | UserDTO['status'];

interface UserQueryForm {
  keyword?: string;
  status: UserStatusFilter;
}

const DEFAULT_USER_FILTERS: UserQueryForm = {
  keyword: '',
  status: 'all'
};

const userStatusOptions: Array<{ value: UserStatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'invited', label: '邀请中' },
  { value: 'suspended', label: '已冻结' },
  { value: 'archived', label: '已归档' }
];

export default function UserManagementPage() {
  const { message } = App.useApp();
  const screens = Grid.useBreakpoint();
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();
  const queryFormRef = useRef<ProFormInstance<UserQueryForm> | undefined>(undefined);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserDTO>();
  const [userStatus, setUserStatus] = useState<UserStatusFilter>('all');
  const [userTableState, setUserTableState] = useRemoteTableState({
    prefix: 'users',
    defaultPageSize: 20
  });

  const userParams = useMemo(
    () => ({
      ...userTableState,
      status: userStatus === 'all' ? undefined : userStatus
    }),
    [userStatus, userTableState]
  );
  const usersQuery = useUsersTable(userParams);
  const teamsQuery = useTeams();
  const users = usersQuery.error ? [] : (usersQuery.data?.data ?? []);
  const total = usersQuery.data?.pagination?.total ?? users.length;
  const teams = teamsQuery.data ?? [];

  const resetPassword = useResetUserPassword({
    onSuccess: () => message.success('密码已重置，用户下次登录必须修改密码'),
    onError: (error) => message.error(error.message || '密码重置失败，请稍后重试')
  });
  const clearFailures = useClearUserLoginFailures({
    onSuccess: () => message.success('登录错误次数已清除'),
    onError: (error) => message.error(error.message || '登录错误次数清除失败，请稍后重试')
  });
  const suspendUser = useSuspendUser({
    onSuccess: () => message.success('账号已停用'),
    onError: (error) => message.error(error.message || '账号停用失败，请稍后重试')
  });
  const restoreUser = useRestoreUser({
    onSuccess: () => message.success('账号已恢复'),
    onError: (error) => message.error(error.message || '账号恢复失败，请稍后重试')
  });

  const handleUserQuery = (values: UserQueryForm) => {
    setUserStatus(values.status ?? 'all');
    setUserTableState({
      search: values.keyword?.trim() || undefined,
      page: 1
    });
  };

  const resetUserQuery = () => {
    queryFormRef.current?.setFieldsValue(DEFAULT_USER_FILTERS);
    setUserStatus('all');
    setUserTableState({
      search: undefined,
      page: 1,
      sort: undefined,
      order: undefined
    });
  };

  const userColumns: ProColumns<UserDTO>[] = useMemo(
    () => [
      {
        title: '搜索',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        order: 2,
        fieldProps: {
          allowClear: true,
          placeholder: '搜索账号或姓名'
        }
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'statusFilter',
        valueType: 'select',
        hideInTable: true,
        order: 1,
        fieldProps: {
          options: userStatusOptions,
          allowClear: false
        }
      },
      {
        title: '账号',
        dataIndex: 'email',
        key: 'email',
        search: false,
        width: 250,
        render: (_dom, user) => <CopyableText value={user.email} ellipsis />
      },
      {
        title: '用户',
        dataIndex: 'displayName',
        key: 'displayName',
        search: false,
        width: 180,
        render: (_dom, user) => (
          <Text strong ellipsis title={user.displayName}>
            {user.displayName}
          </Text>
        )
      },
      {
        title: '团队',
        key: 'team',
        search: false,
        width: 260,
        render: (_dom, user) => {
          const path = teamPathForUser(user, teams);
          return (
            <Text ellipsis title={path}>
              {path}
            </Text>
          );
        }
      },
      {
        title: '角色',
        dataIndex: 'roles',
        key: 'roles',
        search: false,
        width: 210,
        render: (_dom, user) => (
          <Space size={[4, 4]} wrap>
            {(user.roles ?? []).map((role) => (
              <RoleTag key={role} value={role} />
            ))}
            {!user.roles?.length ? <Text type="secondary">未分配</Text> : null}
          </Space>
        )
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        search: false,
        width: 105,
        render: (_dom, user) => <StatusTag value={user.status} />
      },
      {
        title: '登录安全',
        key: 'loginSecurity',
        search: false,
        width: 170,
        render: (_dom, user) => <LoginSecuritySummary user={user} />
      },
      {
        title: '最近登录',
        dataIndex: 'lastLoginAt',
        key: 'lastLoginAt',
        search: false,
        width: 180,
        render: (_dom, user) => formatFullDateTime(user.lastLoginAt)
      },
      {
        title: '操作',
        key: 'actions',
        valueType: 'option',
        search: false,
        width: 160,
        fixed: 'right',
        render: (_dom, user) => (
          <TableActionGroup
            maxVisible={1}
            actions={[
              {
                key: 'view-calls',
                label: '查看调用',
                type: 'link',
                icon: <Activity size={14} />,
                ariaLabel: `查看用户 ${user.email || user.displayName || user.id} 的模型调用`,
                onClick: () => {
                  const q = user.email?.trim() || user.id;
                  navigate(gatewayRequestTracesPath(tenantId, { q }));
                }
              },
              {
                key: 'reset-password',
                label: '重置密码',
                icon: <ShieldCheck size={14} />,
                confirm: {
                  title: '重置用户密码',
                  okText: '确认重置',
                  subject: user.email,
                  impact: '旧密码将立即失效，并重置为当前租户初始密码。',
                  recoverability: '用户首次使用新密码登录后必须修改密码。',
                  auditNote: '本次操作将写入租户操作审计。',
                  tone: 'warning'
                },
                onClick: async () => {
                  await resetPassword.mutateAsync(user.id);
                }
              },
              {
                key: 'clear-failures',
                label: '清除错误次数',
                disabled: !user.loginFailureCount,
                disabledReason: !user.loginFailureCount ? '当前没有登录失败计数' : undefined,
                confirm: {
                  title: '清除登录错误次数',
                  okText: '确认清除',
                  subject: user.email,
                  impact: '立即解除该账号的登录保护计数，不删除历史登录记录。',
                  recoverability: '后续登录失败会重新累计。',
                  auditNote: '本次操作将写入租户操作审计。',
                  tone: 'warning'
                },
                onClick: async () => {
                  await clearFailures.mutateAsync(user.id);
                }
              },
              user.status === 'suspended'
                ? {
                    key: 'restore',
                    label: '恢复账号',
                    confirm: {
                      title: '恢复用户账号',
                      okText: '确认恢复',
                      subject: user.email,
                      impact: '用户将恢复登录和工作区访问能力。',
                      auditNote: '本次操作将写入租户操作审计。',
                      tone: 'warning' as const
                    },
                    onClick: async () => {
                      await restoreUser.mutateAsync(user.id);
                    }
                  }
                : {
                    key: 'suspend',
                    label: '停用账号',
                    danger: true,
                    confirm: {
                      title: '停用用户账号',
                      okText: '确认停用',
                      subject: user.email,
                      impact: '用户将无法继续登录当前工作区。',
                      recoverability: '租户管理员可在此页面恢复账号。',
                      auditNote: '本次操作将写入租户操作审计。',
                      tone: 'danger' as const
                    },
                    onClick: async () => {
                      await suspendUser.mutateAsync(user.id);
                    }
                  }
            ]}
          />
        )
      }
    ],
    [clearFailures, navigate, resetPassword, restoreUser, suspendUser, teams, tenantId]
  );

  return (
    <ProPageContainer
      surface="admin"
      className="tenant-user-management-page tenant-access-list-page"
    >
      <DataProTable<UserDTO, UserQueryForm>
        rowKey="id"
        className="tenant-users-table"
        columns={userColumns}
        dataSource={users}
        loading={usersQuery.isLoading}
        listTitle="用户列表"
        total={total}
        totalUnit="人"
        columnsStateKey="tenant-user-management-protable-v1"
        loadError={
          usersQuery.error
            ? {
                message: '用户列表加载失败',
                onRetry: () => {
                  void usersQuery.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{
          initialValues: {
            keyword: userTableState.search ?? '',
            status: userStatus
          }
        }}
        onSubmit={handleUserQuery}
        onReset={resetUserQuery}
        options={{
          reload: () => {
            void usersQuery.refetch();
            void teamsQuery.refetch();
          }
        }}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            aria-label="邀请成员"
            icon={<Plus size={14} aria-hidden />}
            onClick={() => setCreateOpen(true)}
          >
            {screens.sm ? '邀请成员' : null}
          </Button>
        ]}
        pagination={{
          current: usersQuery.data?.pagination?.current ?? userTableState.page,
          pageSize: usersQuery.data?.pagination?.pageSize ?? userTableState.pageSize,
          total
        }}
        onChange={(pagination, _filters, sorter) => {
          const activeSorter = Array.isArray(sorter) ? sorter.find((item) => item.order) : sorter;
          const field = activeSorter?.field;
          const sort =
            typeof activeSorter?.columnKey === 'string'
              ? activeSorter.columnKey
              : typeof field === 'string'
                ? field
                : undefined;
          const order =
            activeSorter?.order === 'ascend'
              ? 'asc'
              : activeSorter?.order === 'descend'
                ? 'desc'
                : undefined;
          setUserTableState({
            page: pagination.current ?? userTableState.page,
            pageSize: pagination.pageSize ?? userTableState.pageSize,
            sort,
            order
          });
        }}
        rowClassName="admin-row-clickable"
        onRow={(user) => ({ onClick: () => setSelectedUser(user) })}
        locale={{
          emptyText: '暂无用户'
        }}
      />

      <InviteMemberModal
        key={tenantId ?? 'current'}
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
      />
      <UserDetailDrawer
        user={selectedUser}
        teamPath={selectedUser ? teamPathForUser(selectedUser, teams) : ''}
        onClose={() => setSelectedUser(undefined)}
      />
    </ProPageContainer>
  );
}

function InviteMemberModal({ open, onCancel }: { open: boolean; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal open={open} overlaySize="compact" title="邀请成员" footer={null} onCancel={onCancel}>
      <p>成员使用自己的账号加入企业。已有账号保持不变，新用户自行注册；企业不设置个人账号密码。</p>
      {code ? (
        <>
          <p>邀请码有效期为 24 小时。请仅分享给需要加入本企业的成员。</p>
          <CopyableText value={code} />
        </>
      ) : (
        <PrimaryActionButton
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const result = await apiCommand<{ code: string }>('/api/v1/enterprise-codes', {
                label: '成员邀请',
                expiresAt: new Date(Date.now() + 86400000).toISOString()
              });
              setCode(result.code);
            } catch {
              setError('无法创建邀请码，请确认企业管理权限后重试。');
            } finally {
              setBusy(false);
            }
          }}
        >
          生成邀请码
        </PrimaryActionButton>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}

function UserDetailDrawer({
  user,
  teamPath,
  onClose
}: {
  user?: UserDTO;
  teamPath: string;
  onClose: () => void;
}) {
  const { message } = App.useApp();

  const delivery = useUserDelivery();
  const [deliveredCredential, setDeliveredCredential] = useState<{
    userId: string;
    response: MemberDeliveryResponse;
  }>();
  const temporaryPassword =
    deliveredCredential && deliveredCredential.userId === user?.id
      ? deliveredCredential.response.temporaryPassword?.trim()
      : undefined;

  const closeDrawer = () => {
    setDeliveredCredential(undefined);
    delivery.reset();
    onClose();
  };

  const loadTemporaryPassword = async () => {
    if (!user) return;
    try {
      const response = await delivery.mutateAsync(user.id);
      setDeliveredCredential({ userId: user.id, response });
      if (!response.passwordChangeRequired || !response.temporaryPassword?.trim()) {
        message.warning('该用户当前没有可交付的临时密码');
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '临时密码读取失败');
    }
  };

  const copyTemporaryPassword = async () => {
    if (!temporaryPassword) return;
    try {
      if (!(await copyTextToClipboard(temporaryPassword))) throw new Error('复制失败');
      message.success('临时密码已复制');
    } catch {
      message.error('临时密码复制失败，请手动选择后复制');
    }
  };

  return (
    <Drawer title="用户详情" overlaySize="standard" open={Boolean(user)} onClose={closeDrawer}>
      {user ? (
        <Descriptions column={1} size="small" bordered>
          <Descriptions.Item label="姓名">{user.displayName}</Descriptions.Item>
          <Descriptions.Item label="账号">
            <CopyableText value={user.email} />
          </Descriptions.Item>
          <Descriptions.Item label="状态">
            <StatusTag value={user.status} />
          </Descriptions.Item>
          <Descriptions.Item label="团队">{teamPath}</Descriptions.Item>
          <Descriptions.Item label="角色">
            <Space wrap>
              {(user.roles ?? []).map((role) => (
                <RoleTag key={role} value={role} />
              ))}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="首次登录改密">
            {user.passwordResetRequired ? '需要' : '不需要'}
          </Descriptions.Item>
          {user.passwordResetRequired ? (
            <Descriptions.Item label="临时密码">
              {temporaryPassword ? (
                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                  <FieldActions
                    field={
                      <Input.Password aria-label="临时密码" readOnly value={temporaryPassword} />
                    }
                    actions={<Button onClick={() => void copyTemporaryPassword()}>复制</Button>}
                  />
                  <Text type="secondary">
                    仅用于首次登录；用户修改密码后，该临时密码将立即失效。
                  </Text>
                </Space>
              ) : (
                <Button
                  size="small"
                  loading={delivery.isPending}
                  onClick={() => void loadTemporaryPassword()}
                >
                  读取临时密码
                </Button>
              )}
            </Descriptions.Item>
          ) : null}
          <Descriptions.Item label="登录错误次数">{user.loginFailureCount ?? 0}</Descriptions.Item>
          <Descriptions.Item label="最近登录">
            {formatFullDateTime(user.lastLoginAt)}
          </Descriptions.Item>
          <Descriptions.Item label="创建时间">
            {formatFullDateTime(user.createdAt)}
          </Descriptions.Item>
        </Descriptions>
      ) : null}
    </Drawer>
  );
}

function teamPathForUser(user: UserDTO, teams: Parameters<typeof formatTeamPath>[0]) {
  return formatTeamPath(teams, user.teamId, user.teamName || '未分配团队');
}

function LoginSecuritySummary({ user }: { user: UserDTO }) {
  if (user.loginLocked) return <Tag color="red">已临时锁定</Tag>;
  if ((user.loginFailureCount ?? 0) > 0) {
    return <Tag color="orange">失败 {user.loginFailureCount} 次</Tag>;
  }
  if (user.passwordResetRequired) return <Tag color="blue">待首次改密</Tag>;
  return <Tag color="green">正常</Tag>;
}
