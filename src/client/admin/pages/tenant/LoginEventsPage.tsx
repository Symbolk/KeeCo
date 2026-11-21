import type { ProColumns, ProFormInstance } from '@keeco/components/advanced/ProControls';
import { Button, CopyableText, Descriptions, Drawer, Tag } from '@keeco/components/basic';
import { useSearchParams } from 'react-router-dom';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useMemo, useRef, useState } from 'react';
import type {
  LoginEventDTO,
  LoginEventQuery,
  LoginEventResult,
  LoginMethod,
  LoginSurface
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useLoginEventsTable } from '@keeco/shared/hooks';
import { DataProTable, ProPageContainer } from '@keeco/components/advanced';
import { useRemoteTableState } from '@keeco/components';

interface LoginEventQueryForm {
  keyword?: string;
  method: LoginMethod | 'all';
  result: LoginEventResult | 'all';
  surface: LoginSurface | 'all';
  range?: [Dayjs, Dayjs];
}

interface LoginEventFilterState {
  method: LoginMethod | 'all';
  result: LoginEventResult | 'all';
  surface: LoginSurface | 'all';
  from?: string;
  to?: string;
}

const DEFAULT_LOGIN_EVENT_FILTERS: LoginEventQueryForm = {
  keyword: '',
  method: 'all',
  result: 'all',
  surface: 'all'
};

const DEFAULT_FILTER_STATE: LoginEventFilterState = {
  method: 'all',
  result: 'all',
  surface: 'all'
};

export default function LoginEventsPage() {
  const [routeParams, setRouteParams] = useSearchParams();
  const memberId = routeParams.get('logins_member') || undefined;
  const queryFormRef = useRef<ProFormInstance<LoginEventQueryForm> | undefined>(undefined);
  const [selectedEvent, setSelectedEvent] = useState<LoginEventDTO>();
  const [filters, setFilters] = useState<LoginEventFilterState>(DEFAULT_FILTER_STATE);
  const [tableState, setTableState] = useRemoteTableState({
    prefix: 'logins',
    defaultPageSize: 20
  });
  const params = useMemo<LoginEventQuery>(
    () => ({
      ...tableState,
      userId: memberId,
      method: filters.method === 'all' ? undefined : filters.method,
      result: filters.result === 'all' ? undefined : filters.result,
      surface: filters.surface === 'all' ? undefined : filters.surface,
      from: filters.from,
      to: filters.to
    }),
    [
      filters.from,
      filters.method,
      filters.result,
      filters.surface,
      filters.to,
      memberId,
      tableState
    ]
  );
  const query = useLoginEventsTable(params);
  const events = query.error ? [] : (query.data?.data ?? []);
  const total = query.data?.pagination?.total ?? events.length;

  const handleLoginEventQuery = (values: LoginEventQueryForm) => {
    setTableState({
      search: values.keyword?.trim() || undefined,
      page: 1
    });
    setFilters({
      method: values.method ?? 'all',
      result: values.result ?? 'all',
      surface: values.surface ?? 'all',
      from: values.range?.[0] ? dayjs(values.range[0]).toISOString() : undefined,
      to: values.range?.[1] ? dayjs(values.range[1]).toISOString() : undefined
    });
  };

  const resetLoginEventQuery = () => {
    queryFormRef.current?.setFieldsValue(DEFAULT_LOGIN_EVENT_FILTERS);
    setTableState({
      search: undefined,
      page: 1,
      sort: undefined,
      order: undefined
    });
    setFilters(DEFAULT_FILTER_STATE);
  };

  const columns: ProColumns<LoginEventDTO>[] = useMemo(
    () => [
      {
        title: '搜索',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        order: 5,
        fieldProps: {
          allowClear: true,
          placeholder: '搜索登录账号'
        }
      },
      {
        title: '登录方式',
        dataIndex: 'method',
        key: 'method',
        valueType: 'select',
        order: 4,
        width: 125,
        fieldProps: {
          options: loginMethodOptions,
          allowClear: false,
          popupMatchSelectWidth: false
        },
        render: (_dom, record) => loginMethodLabel[record.method]
      },
      {
        title: '结果',
        dataIndex: 'result',
        key: 'result',
        valueType: 'select',
        order: 3,
        width: 105,
        fieldProps: {
          options: loginResultOptions,
          allowClear: false
        },
        render: (_dom, record) => <LoginResultTag result={record.result} />
      },
      {
        title: '登录入口',
        dataIndex: 'surface',
        key: 'surface',
        valueType: 'select',
        hideInTable: true,
        order: 2,
        fieldProps: {
          options: loginSurfaceOptions,
          allowClear: false,
          popupMatchSelectWidth: false
        }
      },
      {
        title: '登录时间',
        dataIndex: 'range',
        key: 'range',
        valueType: 'dateTimeRange',
        hideInTable: true,
        order: 1,
        fieldProps: {
          showTime: true
        }
      },
      {
        title: '登录时间',
        dataIndex: 'occurredAt',
        key: 'occurredAt',
        search: false,
        width: 180,
        render: (_dom, record) => formatFullDateTime(record.occurredAt)
      },
      {
        title: '账号',
        dataIndex: 'account',
        key: 'account',
        search: false,
        width: 250,
        render: (_dom, record) => <CopyableText value={record.account} ellipsis />
      },
      {
        title: '登录 IP',
        dataIndex: 'ipAddress',
        key: 'ipAddress',
        search: false,
        width: 145,
        render: (_dom, record) => fallbackText(record.ipAddress)
      },
      {
        title: '浏览器',
        dataIndex: 'browser',
        key: 'browser',
        search: false,
        width: 135,
        render: (_dom, record) => fallbackText(record.browser)
      },
      {
        title: '操作系统',
        dataIndex: 'operatingSystem',
        key: 'operatingSystem',
        search: false,
        width: 125,
        render: (_dom, record) => fallbackText(record.operatingSystem)
      },
      {
        title: '设备',
        dataIndex: 'deviceType',
        key: 'deviceType',
        search: false,
        width: 95,
        render: (_dom, record) => deviceLabel[record.deviceType]
      }
    ],
    []
  );

  return (
    <ProPageContainer surface="admin" className="tenant-login-events-page tenant-access-list-page">
      <div className="tenant-access-list-content">
        {memberId && (
          <p>
            成员：{routeParams.get('logins_member_label') || memberId}
            <Button
              type="link"
              onClick={() =>
                setRouteParams(
                  (previous) => {
                    const next = new URLSearchParams(previous);
                    next.delete('logins_member');
                    next.delete('logins_member_label');
                    next.delete('logins_page');
                    return next;
                  },
                  { replace: true }
                )
              }
            >
              查看全部登录记录
            </Button>
          </p>
        )}
        <DataProTable<LoginEventDTO, LoginEventQueryForm>
          rowKey="id"
          className="tenant-login-events-table"
          columns={columns}
          dataSource={events}
          loading={query.isLoading}
          listTitle="登录记录"
          total={total}
          totalUnit="条"
          columnsStateKey="tenant-login-events-protable-v1"
          loadError={
            query.error
              ? {
                  message: '登录记录加载失败',
                  onRetry: () => {
                    void query.refetch();
                  }
                }
              : null
          }
          formRef={queryFormRef}
          form={{
            initialValues: {
              keyword: tableState.search ?? '',
              method: filters.method,
              result: filters.result,
              surface: filters.surface,
              range:
                filters.from && filters.to
                  ? ([dayjs(filters.from), dayjs(filters.to)] as [Dayjs, Dayjs])
                  : undefined
            }
          }}
          onSubmit={handleLoginEventQuery}
          onReset={resetLoginEventQuery}
          options={{
            reload: () => {
              void query.refetch();
            }
          }}
          pagination={{
            current: query.data?.pagination?.current ?? tableState.page,
            pageSize: query.data?.pagination?.pageSize ?? tableState.pageSize,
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
            setTableState({
              page: pagination.current ?? tableState.page,
              pageSize: pagination.pageSize ?? tableState.pageSize,
              sort,
              order
            });
          }}
          rowClassName="admin-row-clickable"
          onRow={(event) => ({ onClick: () => setSelectedEvent(event) })}
          locale={{
            emptyText: query.error ? '登录记录加载失败，请重试' : '暂无登录记录'
          }}
        />

        <LoginEventDrawer event={selectedEvent} onClose={() => setSelectedEvent(undefined)} />
      </div>
    </ProPageContainer>
  );
}

function LoginEventDrawer({ event, onClose }: { event?: LoginEventDTO; onClose: () => void }) {
  return (
    <Drawer title="登录详情" overlaySize="standard" open={Boolean(event)} onClose={onClose}>
      {event ? (
        <Descriptions column={1} size="small" bordered>
          <Descriptions.Item label="登录时间">
            {formatFullDateTime(event.occurredAt)}
          </Descriptions.Item>
          <Descriptions.Item label="账号">
            <CopyableText value={event.account} />
          </Descriptions.Item>
          <Descriptions.Item label="登录 IP">
            <CopyableText value={event.ipAddress} fallback="—" />
          </Descriptions.Item>
          <Descriptions.Item label="登录方式">{loginMethodLabel[event.method]}</Descriptions.Item>
          <Descriptions.Item label="登录结果">
            <LoginResultTag result={event.result} />
          </Descriptions.Item>
          <Descriptions.Item label="失败原因">{loginReasonLabel(event.reason)}</Descriptions.Item>
          {event.result !== 'success' ? (
            <>
              <Descriptions.Item label="累计失败次数">{event.failureCount}</Descriptions.Item>
              <Descriptions.Item label="剩余尝试次数">{event.remainingAttempts}</Descriptions.Item>
            </>
          ) : null}
          <Descriptions.Item label="登录入口">{surfaceLabel[event.surface]}</Descriptions.Item>
          <Descriptions.Item label="浏览器">{fallbackText(event.browser)}</Descriptions.Item>
          <Descriptions.Item label="操作系统">
            {fallbackText(event.operatingSystem)}
          </Descriptions.Item>
          <Descriptions.Item label="设备">{deviceLabel[event.deviceType]}</Descriptions.Item>
          <Descriptions.Item label="User-Agent">
            <CopyableText value={event.userAgent} code fallback="—" />
          </Descriptions.Item>
          <Descriptions.Item label="请求 ID">
            <CopyableText value={event.requestId} code fallback="—" />
          </Descriptions.Item>
        </Descriptions>
      ) : null}
    </Drawer>
  );
}

function LoginResultTag({ result }: { result: LoginEventResult }) {
  const mapping = {
    success: { color: 'green', label: '成功' },
    failure: { color: 'red', label: '失败' },
    limited: { color: 'orange', label: '受限' }
  } as const;
  return <Tag color={mapping[result].color}>{mapping[result].label}</Tag>;
}

const loginMethodLabel: Record<LoginMethod, string> = {
  unknown: '未记录（历史会话）',
  password: '账号密码',
  email_otp: '邮箱验证码',
  feishu: '飞书',
  wecom: '企业微信',
  dingtalk: '钉钉'
};

const loginMethodOptions = [
  { value: 'all', label: '全部方式' },
  ...Object.entries(loginMethodLabel).map(([value, label]) => ({ value, label }))
];

const loginResultOptions = [
  { value: 'all', label: '全部结果' },
  { value: 'success', label: '成功' },
  { value: 'failure', label: '失败' },
  { value: 'limited', label: '受限' }
];

const loginSurfaceOptions = [
  { value: 'all', label: '全部入口' },
  { value: 'app', label: '应用' },
  { value: 'admin', label: '租户管理台' },
  { value: 'platform', label: '平台管理台' }
];

const surfaceLabel: Record<LoginEventDTO['surface'], string> = {
  unknown: '未记录',
  app: '应用',
  admin: '租户管理台',
  platform: '平台管理台'
};

const deviceLabel: Record<LoginEventDTO['deviceType'], string> = {
  desktop: '桌面端',
  mobile: '手机',
  tablet: '平板',
  other: '其他'
};

const reasonLabels: Record<string, string> = {
  account_not_found: '账号不存在',
  invalid_credentials: '密码错误',
  authentication_failed: '账号或凭据无效',
  account_inactive: '账号已停用',
  tenant_inactive: '工作区已停用',
  login_access_unavailable: '账号没有可用的登录权限',
  email_domain_not_allowed: '邮箱域名不允许登录',
  login_locked: '错误次数过多，账号已临时锁定'
};

function loginReasonLabel(reason: string) {
  if (!reason) return '—';
  return reasonLabels[reason] ?? '登录未完成';
}

function fallbackText(value?: string) {
  return value?.trim() || '—';
}
