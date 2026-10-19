import { copyTextToClipboard } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Modal, Skeleton } from '@keeco/components/basic';
import {
  ArrowUpRight,
  Check,
  Copy,
  Laptop,
  Monitor,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Tablet,
  Wifi
} from 'lucide-react';
import { apiRequest } from '@keeco/shared/api/client';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import './ProfileDevicesSection.css';

type Device = {
  id: string;
  name: string;
  platform: string;
  browser: string;
  kind: 'desktop' | 'phone' | 'tablet' | 'unknown';
  firstIp: string | null;
  lastIp: string | null;
  firstLoginAt: string;
  lastLoginAt: string;
  lastSeenAt: string;
  primary: boolean;
  blocked: boolean;
  current: boolean;
  online: boolean;
};
type Action = 'primary' | 'block' | 'allow';
const queryKey = ['account', 'login-devices'];
function date(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date(value));
}
function DeviceIcon({ kind, size = 24 }: { kind: Device['kind']; size?: number }) {
  const Icon =
    kind === 'phone'
      ? Smartphone
      : kind === 'tablet'
        ? Tablet
        : kind === 'desktop'
          ? Laptop
          : Monitor;
  return <Icon size={size} strokeWidth={1.5} aria-hidden />;
}
export default function ProfileDevicesSection() {
  const { message, modal } = App.useApp();
  const presenceAvailable = useHostFeature('loginPresence');
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'allowed' | 'blocked'>('allowed');
  const [pending, setPending] = useState<{ device: Device; action: Action } | null>(null);
  const query = useQuery({
    queryKey,
    queryFn: () =>
      apiRequest<{ data: Device[]; legacySessions?: number }>('/api/v1/account/devices'),
    refetchInterval: 10_000
  });
  const mutation = useMutation({
    mutationFn: ({ device, action }: { device: Device; action: Action }) =>
      apiRequest(`/api/v1/account/devices/${device.id}`, { method: 'POST', body: { action } }),
    onSuccess: async () => {
      setPending(null);
      void message.success('设备设置已更新');
      await qc.invalidateQueries({ queryKey });
    },
    onError: (error: Error) => {
      void message.error(error.message);
      void qc.invalidateQueries({ queryKey });
    }
  });
  const devices = query.data?.data ?? [];
  const legacyCount = query.data?.legacySessions ?? 0;
  const revokeLegacy = useMutation({
    mutationFn: () => apiRequest('/api/v1/account/devices/revoke-legacy', { method: 'POST' }),
    onSuccess: async () => {
      void message.success('旧登录已退出');
      await qc.invalidateQueries({ queryKey });
    },
    onError: (error: Error) => {
      void message.error(error.message);
    }
  });
  const primary = devices.find((d) => d.primary);
  const allowed = devices.filter((d) => !d.blocked);
  const blocked = devices.filter((d) => d.blocked);
  const visible = filter === 'allowed' ? allowed.filter((d) => !d.primary) : blocked;
  const online = allowed.filter((d) => d.online).length;
  const status = (device: Device) => (
    <span
      className={`device-status${presenceAvailable && device.online ? ' is-online' : ''}${device.blocked ? ' is-blocked' : ''}`}
    >
      <i />
      {device.blocked
        ? '已禁止访问'
        : !presenceAvailable
          ? '在线状态未知'
          : device.online
            ? '在线'
            : '离线'}
    </span>
  );
  const deviceCode = (device: Device) => (
    <div className="device-code">
      <span>设备码</span>
      <code title={device.id}>{device.id}</code>
      <Button
        type="text"
        size="small"
        icon={<Copy size={13} />}
        aria-label={`复制 ${device.name} 设备码`}
        onClick={() => {
          void copyTextToClipboard(device.id).then((copied) => {
            if (copied) void message.success('设备码已复制');
            else void message.error('复制失败，请手动选择设备码');
          });
        }}
      />
    </div>
  );
  const details = (device: Device) => (
    <dl className="device-details">
      <div>
        <dt>最近访问 IP</dt>
        <dd>{device.lastIp ?? '未能确认来源'}</dd>
      </div>
      <div>
        <dt>最近登录</dt>
        <dd>{date(device.lastLoginAt)}</dd>
      </div>
      <div>
        <dt>最近活动</dt>
        <dd>{date(device.lastSeenAt)}</dd>
      </div>
    </dl>
  );
  return (
    <section className="login-devices" aria-label="登录设备管理">
      <header className="devices-heading">
        <h1>登录设备</h1>
        <Button
          type="text"
          icon={<RefreshCw size={16} />}
          loading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          刷新
        </Button>
      </header>
      {query.isError && (
        <Alert
          type="error"
          showIcon
          title="设备信息暂时无法加载"
          description={query.error.message}
          action={
            <Button type="text" onClick={() => void query.refetch()}>
              重试
            </Button>
          }
        />
      )}
      {query.isPending ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        query.data && (
          <>
            <div className="devices-summary">
              <span>
                <Wifi size={16} />
                {presenceAvailable ? (
                  <>
                    <b>{online}</b> 台设备在线
                  </>
                ) : (
                  '在线状态暂不可用'
                )}
              </span>
              <span>
                <b>{allowed.length}</b> 台允许访问
              </span>
            </div>
            {legacyCount > 0 && (
              <Alert
                className="devices-legacy-notice"
                type="info"
                showIcon
                title={`还有 ${legacyCount} 个旧登录尚未退出`}
                action={
                  <Button
                    type="text"
                    loading={revokeLegacy.isPending}
                    onClick={() =>
                      modal.confirm({
                        title: '退出所有未识别的旧登录？',
                        content: '这些登录需要重新验证身份。当前设备和已识别设备不会退出。',
                        okText: '退出旧登录',
                        cancelText: '取消',
                        okButtonProps: { danger: true },
                        onOk: () => revokeLegacy.mutateAsync()
                      })
                    }
                  >
                    退出旧登录
                  </Button>
                }
              />
            )}
            {primary && (
              <article className="device-primary" aria-label={`主设备 ${primary.name}`}>
                <div className="device-primary-top">
                  <span className="device-primary-label">
                    <ShieldCheck size={16} />
                    主设备
                  </span>
                  {status(primary)}
                </div>
                <div className="device-primary-body">
                  <div className="device-illustration">
                    <DeviceIcon kind={primary.kind} size={62} />
                    <span>
                      <Check size={13} />
                    </span>
                  </div>
                  <div className="device-row-identity">
                    <div className="device-title">
                      <h2>{primary.name}</h2>
                      {primary.current && <span className="device-current">当前设备</span>}
                    </div>
                    {deviceCode(primary)}
                  </div>
                </div>
                {details(primary)}
              </article>
            )}
            <section className="devices-list-section" aria-label="其他登录设备">
              <div className="devices-list-toolbar">
                <div className="devices-tabs" role="tablist" aria-label="设备访问状态">
                  <ControlButton
                    role="tab"
                    aria-selected={filter === 'allowed'}
                    onClick={() => setFilter('allowed')}
                  >
                    其他设备 <span>{allowed.filter((d) => !d.primary).length}</span>
                  </ControlButton>
                  <ControlButton
                    role="tab"
                    aria-selected={filter === 'blocked'}
                    onClick={() => setFilter('blocked')}
                  >
                    已禁止 <span>{blocked.length}</span>
                  </ControlButton>
                </div>
              </div>
              {visible.length === 0 ? (
                <div className="devices-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={filter === 'blocked' ? '暂无被禁止的设备' : '暂无其他设备'}
                  />
                </div>
              ) : (
                <div className="devices-list">
                  {visible.map((device) => (
                    <article
                      key={device.id}
                      className={`device-row${device.blocked ? ' device-row-blocked' : ''}`}
                      aria-label={device.name}
                    >
                      <div className="device-row-heading">
                        <div className="device-row-icon">
                          <DeviceIcon kind={device.kind} />
                        </div>
                        <div className="device-row-identity">
                          <div className="device-title">
                            <h3>{device.name}</h3>
                            {device.current && <span className="device-current">当前设备</span>}
                          </div>
                          {deviceCode(device)}
                        </div>
                        {status(device)}
                      </div>
                      {details(device)}
                      <div className="device-row-actions">
                        {device.blocked ? (
                          <Button
                            type="text"
                            icon={<ShieldCheck size={15} />}
                            disabled={mutation.isPending}
                            onClick={() => setPending({ device, action: 'allow' })}
                          >
                            恢复访问
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="text"
                              icon={<ArrowUpRight size={15} />}
                              disabled={mutation.isPending}
                              onClick={() => setPending({ device, action: 'primary' })}
                            >
                              设为主设备
                            </Button>
                            <Button
                              type="text"
                              danger
                              icon={<ShieldOff size={15} />}
                              disabled={mutation.isPending}
                              onClick={() => setPending({ device, action: 'block' })}
                            >
                              禁止访问
                            </Button>
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )
      )}
      <Modal
        open={!!pending}
        title={
          pending?.action === 'primary'
            ? '设为主设备'
            : pending?.action === 'block'
              ? '禁止此设备访问'
              : '恢复设备访问'
        }
        okText={
          pending?.action === 'primary'
            ? '设为主设备'
            : pending?.action === 'block'
              ? '禁止访问'
              : '恢复访问'
        }
        cancelText="取消"
        confirmLoading={mutation.isPending}
        okButtonProps={{ danger: pending?.action === 'block' }}
        closable={!mutation.isPending}
        mask={{ closable: !mutation.isPending }}
        cancelButtonProps={{ disabled: mutation.isPending }}
        onCancel={() => setPending(null)}
        onOk={() => pending && mutation.mutate(pending)}
      >
        <p className="device-confirm-name">{pending?.device.name}</p>
        <p>
          {pending?.action === 'primary'
            ? '原主设备将自动变为普通设备，所有允许访问的设备仍可同时使用。'
            : pending?.action === 'block'
              ? pending.device.current
                ? '这是你正在使用的设备。确认后你将立即退出，需要从其他允许访问的设备恢复权限。'
                : '这台设备将立即退出登录并断开实时连接，恢复访问前无法在此浏览器重新登录。'
              : '恢复后，这台设备可以重新登录。此前的登录状态不会恢复。'}
        </p>
      </Modal>
    </section>
  );
}
