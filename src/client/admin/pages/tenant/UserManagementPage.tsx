import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Form,
  Grid,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { type ProColumns, type ProFormInstance } from '@ant-design/pro-components';
import { Activity, Plus, ShieldCheck } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProTable } from '@keeco/components/advanced';
import { TableActionGroup, useRemoteTableState } from '../../components/DataTable';
import {
  ApiError,
  apiProblemCode,
  type CreateUserRequest,
  type MemberDeliveryResponse,
  type UserDTO
} from '@keeco/shared/api';
import { formatFullDateTime, formatTeamPath, type RoleCode } from '@keeco/shared/domain';
import {
  useClearUserLoginFailures,
  useCreateUser,
  useDefaultInitialPasswordStatus,
  useResetUserPassword,
  useRestoreUser,
  useSuspendUser,
  useTeams,
  useUserDelivery,
  useUsersTable
} from '@keeco/shared/hooks';
import {
  CopyableText,
  RoleTag,
  StatusTag,
  useResponsiveDrawerWidth
} from '@keeco/components/basic';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import './UserManagementPage.css';
import { useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

type UserStatusFilter = 'all' | UserDTO['status'];
type CreateUserFormValues = CreateUserRequest & { confirmDefaultInitialPassword?: string };

interface UserQueryForm {
  keyword?: string;
  status: UserStatusFilter;
}

const DEFAULT_USER_FILTERS: UserQueryForm = {
  keyword: '',
  status: 'all'
};

const roleOptions: Array<{ value: RoleCode; label: string }> = [
  { value: 'member', label: '成员' },
  { value: 'team_owner', label: '团队负责人' },
  { value: 'usage_admin', label: '用量管理员' },
  { value: 'model_admin', label: '模型管理员' },
  { value: 'api_admin', label: 'API 管理员' },
  { value: 'tenant_admin', label: '租户管理员' }
];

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
  const defaultPasswordQuery = useDefaultInitialPasswordStatus();
  const users = usersQuery.error ? [] : (usersQuery.data?.data ?? []);
  const total = usersQuery.data?.pagination?.total ?? users.length;
  const teams = teamsQuery.data ?? [];

  const createUser = useCreateUser({
    onSuccess: () => {
      message.success('用户已创建，可使用租户初始密码登录');
      setCreateOpen(false);
    },
    onError: (error) => message.error(createUserErrorMessage(error))
  });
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
            aria-label="创建用户"
            icon={<Plus size={14} aria-hidden />}
            onClick={() => setCreateOpen(true)}
          >
            {screens.sm ? '创建用户' : null}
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

      <CreateUserModal
        open={createOpen}
        loading={createUser.isPending}
        defaultPasswordConfigured={defaultPasswordQuery.data?.configured === true}
        onCancel={() => setCreateOpen(false)}
        onSubmit={(values) => createUser.mutateAsync(values)}
      />
      <UserDetailDrawer
        user={selectedUser}
        teamPath={selectedUser ? teamPathForUser(selectedUser, teams) : ''}
        onClose={() => setSelectedUser(undefined)}
      />
    </ProPageContainer>
  );
}

function CreateUserModal({
  open,
  loading,
  defaultPasswordConfigured,
  onCancel,
  onSubmit
}: {
  open: boolean;
  loading: boolean;
  defaultPasswordConfigured: boolean;
  onCancel: () => void;
  onSubmit: (values: CreateUserRequest) => Promise<unknown>;
}) {
  const [form] = Form.useForm<CreateUserFormValues>();
  return (
    <Modal
      title="创建用户"
      open={open}
      okText="确认创建"
      cancelText="取消"
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form<CreateUserFormValues>
        form={form}
        layout="vertical"
        initialValues={{ role: 'member' }}
        onFinish={(values) => {
          const request = { ...values };
          delete request.confirmDefaultInitialPassword;
          void onSubmit(request).catch(() => undefined);
        }}
      >
        {!defaultPasswordConfigured && (
          <Alert
            type="warning"
            showIcon
            title="当前租户尚未配置初始密码"
            description="请在创建用户时一并设置。后续新用户将使用该密码，并在首次登录时强制修改。"
            style={{ marginBottom: 16 }}
          />
        )}
        <Form.Item
          name="displayName"
          label="姓名"
          rules={[{ required: true, whitespace: true, message: '请输入姓名' }]}
        >
          <Input placeholder="请输入用户姓名" />
        </Form.Item>
        <Form.Item
          name="email"
          label="登录账号"
          extra="用户将使用该邮箱和租户初始密码登录。"
          rules={[
            { required: true, message: '请输入登录邮箱' },
            { type: 'email', message: '请输入有效的邮箱地址' }
          ]}
        >
          <Input placeholder="name@example.com" />
        </Form.Item>
        <Form.Item name="role" label="角色" rules={[{ required: true, message: '请选择角色' }]}>
          <Select options={roleOptions} />
        </Form.Item>
        {!defaultPasswordConfigured && (
          <>
            <Form.Item
              name="defaultInitialPassword"
              label="租户初始密码"
              extra="至少 12 个字符；创建成功后将作为本租户新用户的默认初始密码。"
              rules={[
                { required: true, message: '请输入租户初始密码' },
                { min: 12, message: '初始密码至少需要 12 个字符' }
              ]}
            >
              <Input.Password autoComplete="new-password" placeholder="请输入至少 12 个字符" />
            </Form.Item>
            <Form.Item
              name="confirmDefaultInitialPassword"
              label="确认初始密码"
              dependencies={['defaultInitialPassword']}
              rules={[
                { required: true, message: '请再次输入租户初始密码' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    return !value || getFieldValue('defaultInitialPassword') === value
                      ? Promise.resolve()
                      : Promise.reject(new Error('两次输入的初始密码不一致'));
                  }
                })
              ]}
            >
              <Input.Password autoComplete="new-password" placeholder="请再次输入初始密码" />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}

function createUserErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (apiProblemCode(error)) {
      case 'default_initial_password_required':
      case 'tenant_default_password_required':
        return '当前租户尚未设置初始密码，请设置后再创建用户';
      case 'invalid_default_initial_password':
        return '初始密码格式不正确，请输入至少 12 个字符';
      case 'invalid_member':
        return '用户信息格式不正确，请检查姓名和登录账号';
      case 'invalid_roles':
        return '所选角色无效，请重新选择';
    }
    if (error.isConflict) {
      return '该登录账号已存在，请更换账号后重试';
    }
  }
  return '创建用户失败，请检查填写内容后重试';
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
  const drawerWidth = useResponsiveDrawerWidth('42vw');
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
      await navigator.clipboard.writeText(temporaryPassword);
      message.success('临时密码已复制');
    } catch {
      message.error('临时密码复制失败，请手动选择后复制');
    }
  };

  return (
    <Drawer title="用户详情" size={drawerWidth} open={Boolean(user)} onClose={closeDrawer}>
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
                  <Space.Compact style={{ width: '100%' }}>
                    <Input.Password aria-label="临时密码" readOnly value={temporaryPassword} />
                    <Button onClick={() => void copyTemporaryPassword()}>复制</Button>
                  </Space.Compact>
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
