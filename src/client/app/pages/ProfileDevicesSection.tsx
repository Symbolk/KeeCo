import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useTranslation } from 'react-i18next';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { copyTextToClipboard } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import './ProfileDevicesSection.css';
import { Disclosure } from '@keeco/components/basic/Disclosure';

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
  return new Intl.DateTimeFormat(interfaceLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date(value));
}
function DeviceIcon({ kind, size = 24 }: { kind: Device['kind']; size?: number }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
export default function ProfileDevicesSection({ collapsible = false }: { collapsible?: boolean }) {
  useInterfaceLanguage();
  const [params] = useSearchParams();
  // Login sessions belong to the Web account service, not native peer pairing.
  // Do not mount its query or mutation controls on a host without that service.
  if (hasMobileNativeCarrier()) return null;
  if (!collapsible) return <AccountLoginDevices />;
  return (
    <Disclosure open={params.get('deviceStatus') === 'blocked' ? true : undefined}>
      <Disclosure.Summary>{interfaceCopy('登录设备管理')}</Disclosure.Summary>
      <AccountLoginDevices hideHeading />
    </Disclosure>
  );
}

function AccountLoginDevices({ hideHeading = false }: { hideHeading?: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useTranslation();
  const { message, modal } = App.useApp();
  const submitting = useRef(false);
  const presenceAvailable = useHostFeature('loginPresence');
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const filter = params.get('deviceStatus') === 'blocked' ? 'blocked' : 'allowed';
  function setFilter(value: 'allowed' | 'blocked') {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === 'blocked') next.set('deviceStatus', value);
        else next.delete('deviceStatus');
        return next;
      },
      { replace: true }
    );
  }
  const [pending, setPending] = useState<{ device: Device; action: Action } | null>(null);
  const query = useQuery({
    queryKey,
    queryFn: () =>
      apiRequest<{ data: Device[]; legacySessions?: number }>('/api/v1/account/devices'),
    retry: false,
    refetchInterval: 10_000
  });
  const mutation = useMutation({
    mutationFn: ({ device, action }: { device: Device; action: Action }) =>
      apiRequest(`/api/v1/account/devices/${device.id}`, { method: 'POST', body: { action } }),
    onSuccess: async () => {
      setPending(null);
      void message.success('设备设置已更新');
      await qc.invalidateQueries({ queryKey });
    }
  });
  function openAction(device: Device, action: Action) {
    mutation.reset();
    setPending({ device, action });
  }
  async function confirmAction() {
    if (!pending || submitting.current) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync(pending);
    } catch {
      // The mutation error is displayed beside the action.
    } finally {
      submitting.current = false;
    }
  }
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
        ? interfaceCopy('已禁止访问')
        : !presenceAvailable
          ? interfaceCopy('在线状态未知')
          : device.online
            ? interfaceCopy('在线')
            : interfaceCopy('离线')}
    </span>
  );
  const deviceCode = (device: Device) => (
    <div className="device-code">
      <span>{interfaceCopy('设备码')}</span>
      <code title={device.id}>{device.id}</code>
      <Button
        type="text"
        size="small"
        icon={<Copy size={13} />}
        aria-label={interfaceCopy('复制 {{v0}} 设备码', { v0: device.name })}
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
        <dt>{interfaceCopy('最近访问 IP')}</dt>
        <dd>{device.lastIp ?? interfaceCopy('未能确认来源')}</dd>
      </div>
      <div>
        <dt>{interfaceCopy('最近登录')}</dt>
        <dd>{date(device.lastLoginAt)}</dd>
      </div>
      <div>
        <dt>{interfaceCopy('最近活动')}</dt>
        <dd>{date(device.lastSeenAt)}</dd>
      </div>
    </dl>
  );
  return (
    <section className="login-devices" aria-label={interfaceCopy('登录设备管理')}>
      <header className="devices-heading">
        {!hideHeading && <h2>{interfaceCopy('登录设备')}</h2>}
        <Button
          variant="outlined"
          icon={<RefreshCw size={16} />}
          loading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {interfaceCopy('刷新')}
        </Button>
      </header>
      {query.isError && (
        <Alert
          type="error"
          showIcon
          title={interfaceCopy('设备信息暂时无法加载')}
          description={query.error.message}
          action={
            <Button type="text" onClick={() => void query.refetch()}>
              {interfaceCopy('重试')}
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
                    <b>{online}</b>
                    {interfaceCopy(' 台设备在线')}
                  </>
                ) : (
                  interfaceCopy('在线状态暂不可用')
                )}
              </span>
              <span>
                <b>{allowed.length}</b>
                {interfaceCopy(' 台允许访问')}
              </span>
            </div>
            {legacyCount > 0 && (
              <Alert
                className="devices-legacy-notice"
                type="info"
                showIcon
                title={interfaceCopy('还有 {{v0}} 个旧登录尚未退出', { v0: legacyCount })}
                action={
                  <Button
                    type="text"
                    loading={revokeLegacy.isPending}
                    onClick={() =>
                      modal.confirm({
                        title: interfaceCopy('退出所有未识别的旧登录？'),
                        content: '这些登录需要重新验证身份。当前设备和已识别设备不会退出。',
                        okText: interfaceCopy('退出旧登录'),
                        cancelText: interfaceCopy('取消'),
                        okButtonProps: { danger: true },
                        onOk: () => revokeLegacy.mutateAsync()
                      })
                    }
                  >
                    {interfaceCopy('退出旧登录')}
                  </Button>
                }
              />
            )}
            {primary && (
              <article
                className="device-primary"
                aria-label={interfaceCopy('主设备 {{v0}}', { v0: primary.name })}
              >
                <div className="device-primary-top">
                  <span className="device-primary-label">
                    <ShieldCheck size={16} />
                    {interfaceCopy('主设备')}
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
                      {primary.current && (
                        <span className="device-current">{interfaceCopy('当前设备')}</span>
                      )}
                    </div>
                    {deviceCode(primary)}
                  </div>
                </div>
                {details(primary)}
              </article>
            )}
            <section className="devices-list-section" aria-label={interfaceCopy('其他登录设备')}>
              <div className="devices-list-toolbar">
                <div
                  className="devices-tabs tm-option-tags"
                  role="tablist"
                  aria-label={interfaceCopy('设备访问状态')}
                >
                  <ControlButton
                    role="tab"
                    aria-selected={filter === 'allowed'}
                    onClick={() => setFilter('allowed')}
                  >
                    {interfaceCopy('其他设备 ')}
                    <span>{allowed.filter((d) => !d.primary).length}</span>
                  </ControlButton>
                  <ControlButton
                    role="tab"
                    aria-selected={filter === 'blocked'}
                    onClick={() => setFilter('blocked')}
                  >
                    {interfaceCopy('已禁止 ')}
                    <span>{blocked.length}</span>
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
                            {device.current && (
                              <span className="device-current">{interfaceCopy('当前设备')}</span>
                            )}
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
                            onClick={() => openAction(device, 'allow')}
                          >
                            {interfaceCopy('恢复访问')}
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="text"
                              icon={<ArrowUpRight size={15} />}
                              disabled={mutation.isPending}
                              onClick={() => openAction(device, 'primary')}
                            >
                              {interfaceCopy('设为主设备')}
                            </Button>
                            <Button
                              type="text"
                              danger
                              icon={<ShieldOff size={15} />}
                              disabled={mutation.isPending}
                              onClick={() => openAction(device, 'block')}
                            >
                              {interfaceCopy('禁止访问')}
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
        overlaySize="standard"
        open={!!pending}
        title={
          pending?.action === 'primary'
            ? interfaceCopy('设为主设备')
            : pending?.action === 'block'
              ? interfaceCopy('禁止此设备访问')
              : interfaceCopy('恢复设备访问')
        }
        okText={
          pending?.action === 'primary'
            ? interfaceCopy('设为主设备')
            : pending?.action === 'block'
              ? interfaceCopy('禁止访问')
              : interfaceCopy('恢复访问')
        }
        cancelText={interfaceCopy('取消')}
        confirmLoading={mutation.isPending}
        okButtonProps={{ danger: pending?.action === 'block' }}
        closable={!mutation.isPending}
        mask={{ closable: !mutation.isPending }}
        cancelButtonProps={{ disabled: mutation.isPending }}
        keyboard={!mutation.isPending}
        onCancel={() => {
          if (!submitting.current) setPending(null);
        }}
        onOk={() => void confirmAction()}
      >
        {mutation.isError && <Alert type="error" showIcon title={mutation.error.message} />}
        <p className="device-confirm-name">{pending?.device.name}</p>
        <StatusNotice
          as="p"
          tone={
            pending?.action === 'primary'
              ? 'info'
              : pending?.action === 'block'
                ? 'warning'
                : 'info'
          }
        >
          {pending?.action === 'primary'
            ? interfaceCopy('原主设备将自动变为普通设备，所有允许访问的设备仍可同时使用。')
            : pending?.action === 'block'
              ? pending.device.current
                ? interfaceCopy(
                    '这是你正在使用的设备。确认后你将立即退出，需要从其他允许访问的设备恢复权限。'
                  )
                : interfaceCopy(
                    '这台设备将立即退出登录并断开实时连接，恢复访问前无法在此浏览器重新登录。'
                  )
              : interfaceCopy('恢复后，这台设备可以重新登录。此前的登录状态不会恢复。')}
        </StatusNotice>
      </Modal>
    </section>
  );
}
