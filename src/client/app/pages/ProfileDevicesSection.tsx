import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Modal, Skeleton } from '@keeco/components/basic';
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Clock3,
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
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'allowed' | 'blocked'>('allowed');
  const [pending, setPending] = useState<{ device: Device; action: Action } | null>(null);
  const query = useQuery({
    queryKey,
    queryFn: () => apiRequest<{ data: Device[] }>('/api/v1/account/devices'),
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
  const primary = devices.find((d) => d.primary);
  const allowed = devices.filter((d) => !d.blocked);
  const blocked = devices.filter((d) => d.blocked);
  const visible = filter === 'allowed' ? allowed.filter((d) => !d.primary) : blocked;
  const online = allowed.filter((d) => d.online).length;
  const status = (device: Device) => (
    <span
      className={`device-status${device.online ? ' is-online' : ''}${device.blocked ? ' is-blocked' : ''}`}
    >
      <i />
      {device.blocked ? '已禁止访问' : device.online ? '在线' : '离线'}
    </span>
  );
  const details = (device: Device) => (
    <dl className="device-details">
      <div>
        <dt>最近访问 IP</dt>
        <dd>{device.lastIp ?? '未记录'}</dd>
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
        <div>
          <span className="devices-eyebrow">账户安全</span>
          <h1>登录设备</h1>
          <p>在不同设备间自在切换，让每一次访问都在掌握之中。</p>
        </div>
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
                <b>{online}</b> 台设备在线
              </span>
              <span>
                <b>{allowed.length}</b> 台允许访问
              </span>
              <span className="devices-multi">
                <Check size={15} />
                多端登录已开启
              </span>
            </div>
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
                  <div>
                    <div className="device-title">
                      <h2>{primary.name}</h2>
                      {primary.current && <span className="device-current">当前设备</span>}
                    </div>
                    <p>你选择的常用设备，始终保留访问权限。</p>
                  </div>
                </div>
                {details(primary)}
                <div className="device-primary-footer">
                  <span>
                    <ShieldCheck size={14} />
                    账号仅保留一台主设备
                  </span>
                  <span>首次登录于 {date(primary.firstLoginAt)}</span>
                </div>
              </article>
            )}
            <section className="devices-list-section" aria-label="其他登录设备">
              <div className="devices-list-toolbar">
                <div className="devices-tabs" role="tablist" aria-label="设备访问状态">
                  <button
                    role="tab"
                    aria-selected={filter === 'allowed'}
                    onClick={() => setFilter('allowed')}
                  >
                    其他设备 <span>{allowed.filter((d) => !d.primary).length}</span>
                  </button>
                  <button
                    role="tab"
                    aria-selected={filter === 'blocked'}
                    onClick={() => setFilter('blocked')}
                  >
                    已禁止 <span>{blocked.length}</span>
                  </button>
                </div>
                <span className="devices-live-note">
                  <Clock3 size={13} />每 10 秒更新
                </span>
              </div>
              {visible.length === 0 ? (
                <div className="devices-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      filter === 'blocked' ? '暂无被禁止的设备' : '其他设备登录后，会出现在这里'
                    }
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
                          <span className="device-first-seen">
                            首次登录 {date(device.firstLoginAt)}
                          </span>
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
            <aside className="devices-explainer">
              <CircleHelp size={17} />
              <div>
                <h3>关于设备与在线状态</h3>
                <p>
                  在线表示设备与 KeeCo 保持实时连接，断网后状态可能延迟约 45
                  秒更新。禁止访问会退出该设备的所有登录，并断开实时连接；恢复后需要重新登录。
                </p>
                <p>
                  设备按浏览器识别。清除
                  Cookie、使用无痕模式或更换浏览器，会被识别为新设备。若发现陌生设备，建议同时修改密码。
                </p>
              </div>
            </aside>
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
