import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Fragment, useContext } from 'react';
import { Disclosure, Switch, Button, ContentState, CopyableText } from '@keeco/components/basic';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthContext } from '../../../shared/auth/AuthContext';
import { ApiError } from '../../../shared/api/errors';
import {
  computerUseApi,
  interactionOpsApi,
  type ComputerUseStatus
} from '../../../shared/api/interactions';
import { useActiveTenantScope } from '../../../shared/api/tenantScope';
import DeviceConsolePage from './DeviceConsolePage';
import { AvailabilityFacts, computerGates, type CapacityFact } from './InteractionAvailability';
import './ComputerUseGuidePage.css';

const permissionNames: Record<string, string> = {
  accessibility: '辅助功能',
  screen_capture: '屏幕录制',
  input_monitoring: '输入监控',
  notifications: '通知',
  filesystem_scoped: '受限文件访问',
  other: '其他权限'
};
const stateNames: Record<string, string> = {
  granted: '已授予',
  denied: '已拒绝',
  prompt: '待授权',
  not_applicable: '不适用',
  unknown: '未知'
};
const capabilityNames: Record<string, string> = {
  ax: '辅助功能树',
  image: '屏幕图像',
  dom: '网页结构',
  activate: '激活',
  set_text: '输入',
  select: '选择',
  scroll: '滚动',
  key: '按键',
  pointer: '指针',
  drag: '拖动',
  'native-window': '原生窗口',
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  ios: 'iOS',
  android: 'Android'
};
const labels = (values: string[]) =>
  values.map((value) => capabilityNames[value] ?? value).join('、') || '无';

function ComputerStatus({
  status,
  capacity,
  refreshing,
  refresh
}: {
  status: ComputerUseStatus;
  capacity: CapacityFact;
  refreshing: boolean;
  refresh: () => void;
}) {
  const { driver, composed, probeError } = status;
  const caps = driver?.verified && composed && !probeError ? status.capabilities : null;
  const branded =
    driver?.verified &&
    status.permissionHost?.name === 'KeeComputerUse' &&
    status.permissionHost.settingsUrl === 'keeco-computer-use://permissions';
  const mac = branded || caps?.platform.os === 'macos';
  const device = mac ? '驱动所在的 Mac' : '驱动所在的设备';
  const reported = new Map(caps?.permissionStates.map((row) => [row.permission, row.state]));
  const permissions = [...new Set(['accessibility', 'screen_capture', ...reported.keys()])];
  const pending = permissions.filter((key) =>
    ['prompt', 'denied'].includes(reported.get(key) ?? '')
  );
  const uncertain = permissions.some(
    (key) => !reported.has(key) || reported.get(key) === 'unknown'
  );
  const target = branded ? 'KeeComputerUse' : driver?.binaryPath;
  const pendingNames = pending.map((key) => permissionNames[key] ?? key).join('、');
  const keeco = computerGates(status).keecoAuthorization;

  let message = '',
    detail = '';
  if (!status.configured) {
    message = '本部署未配置电脑操作';
    detail = '请在服务端配置驱动路径、版本和 SHA-256 后重启服务。';
  } else if (!driver?.verified) {
    message = '驱动未通过校验';
    detail = driver?.failure || '请核对驱动文件、版本和 SHA-256 后重启服务。';
  } else if (!composed) {
    message = '电脑操作能力尚未加载';
    detail = status.composeBlockers?.join('；') || '请检查服务配置后重启。';
  } else if (probeError || !caps) {
    message = '能力探测失败';
    detail = probeError || '尚未取得有效权限状态，请刷新复检。';
  } else if (keeco === 'denied') {
    message = 'KeeCo 授权已拒绝';
    detail = '电脑操作已停止。';
  } else if (keeco === 'revoked') {
    message = 'KeeCo 授权已撤销';
    detail = '电脑操作已停止。';
  } else if (keeco === 'unset') {
    message = '尚未获得 KeeCo 授权';
    detail = '电脑操作不会执行。';
  } else if (pending.length) {
    message = `需要${pendingNames}权限`;
    detail = `请在${device}上为 ${target} 开启${pendingNames}权限。`;
  } else if (uncertain || !caps.available) {
    message = uncertain ? '权限状态尚未确认' : '电脑操作暂不可用';
    detail = `请在${device}上检查权限设置，然后刷新复检。`;
  }

  return (
    <div className="computer-guide">
      <div className="computer-guide-meta">
        <span>
          执行设备 · {mac ? '驱动所在的 Mac' : caps ? labels([caps.platform.os]) : '未确认'}
        </span>
        {caps && status.probedAt && <span>探测于 {formatFullDateTime(status.probedAt)}</span>}
      </div>
      <AvailabilityFacts className="computer-guide-facts" capacity={capacity} status={status} />
      <dl className="computer-guide-facts">
        <dt>能力加载</dt>
        <dd>{composed ? '已加载' : '未加载'}</dd>
        {permissions.map((key) => (
          <Fragment key={key}>
            <dt>{permissionNames[key] ?? key}</dt>
            <dd>{stateNames[reported.get(key) ?? ''] ?? '未确认'}</dd>
          </Fragment>
        ))}
      </dl>
      {message && (
        <StatusNotice as="div" tone="info" className="computer-guide-notice" role="status">
          <strong>{message}</strong>
          <p>{detail}</p>
        </StatusNotice>
      )}
      {branded && (
        <Button
          className="computer-guide-action"
          variant="outlined"
          href="keeco-computer-use://permissions"
        >
          打开本机 KeeComputerUse 权限设置
        </Button>
      )}
      {mac && driver?.verified && pending.length > 0 && (
        <div>
          {pending.map((key) => (
            <div key={key}>
              系统设置 → 隐私与安全性 → {permissionNames[key] ?? key} → {target}
            </div>
          ))}
        </div>
      )}
      {driver?.verified && (
        <Button
          className="computer-guide-action"
          type="primary"
          loading={refreshing}
          onClick={refresh}
        >
          刷新复检
        </Button>
      )}
      {driver && (
        <section className="computer-guide-capabilities" aria-label="驱动与能力">
          <h2>驱动与能力</h2>
          <dl className="computer-guide-facts">
            <dt>驱动 / 平台</dt>
            <dd>
              {branded ? 'KeeComputerUse' : (caps?.providerId ?? driver.binaryPath)}
              {caps && ` · ${labels([caps.platform.os])} / ${caps.platform.arch}`}
            </dd>
            {caps && (
              <>
                <dt>观察 / 动作</dt>
                <dd>
                  {labels(caps.observationModes)} / {labels(caps.actions)}
                </dd>
              </>
            )}
          </dl>
          <Disclosure>
            <Disclosure.Summary>驱动详情</Disclosure.Summary>
            <dl className="computer-guide-facts">
              <dt>配置版本</dt>
              <dd>{driver.version}</dd>
              <dt>驱动路径</dt>
              <dd>
                <CopyableText value={driver.binaryPath} />
              </dd>
              <dt>SHA-256</dt>
              <dd>
                <CopyableText value={driver.sha256} />
              </dd>
              {caps && (
                <>
                  <dt>能力提供方</dt>
                  <dd>
                    {caps.providerId} · {caps.providerVersion}
                  </dd>
                  <dt>支持的界面</dt>
                  <dd>{labels(caps.surfaceKinds)}</dd>
                  <dt>当前可用性</dt>
                  <dd>
                    {caps.available ? '可用' : '不可用'}
                    {!caps.available && caps.availabilityReason && <p>{caps.availabilityReason}</p>}
                  </dd>
                </>
              )}
            </dl>
          </Disclosure>
        </section>
      )}
    </div>
  );
}

export function TenantComputerUseGuidePage() {
  const tenantId = useActiveTenantScope();
  const user = useContext(AuthContext)?.user;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['ops', tenantId, 'computer-use-status', user?.accountId, user?.id],
    queryFn: async ({ queryKey, signal }) => {
      try {
        return await computerUseApi.status(signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          queryClient.setQueryData<ComputerUseStatus | null>(queryKey, null);
        }
        throw error;
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      computerUseApi.setEnabled(enabled, query.data!.setting!.revision),
    onSettled: () => query.refetch()
  });
  const capacityQuery = useQuery({
    queryKey: ['ops', tenantId, 'interaction-capacity', user?.accountId, user?.id],
    queryFn: async ({ queryKey, signal }) => {
      try {
        return await interactionOpsApi.status(signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          queryClient.setQueryData(queryKey, null);
        }
        throw error;
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0
  });
  const capacityDenied =
    capacityQuery.error instanceof ApiError && [401, 403].includes(capacityQuery.error.status);
  const capacityMissing =
    capacityQuery.error instanceof ApiError && capacityQuery.error.status === 404;
  const capacity: CapacityFact = capacityQuery.data
    ? {
        kind: 'ready',
        live: capacityQuery.data.capacity.live,
        maxLive: capacityQuery.data.capacity.maxLive
      }
    : capacityDenied
      ? { kind: 'forbidden' }
      : capacityMissing
        ? { kind: 'unconfigured' }
        : capacityQuery.error
          ? { kind: 'unavailable' }
          : { kind: 'loading' };
  const refresh = () => {
    void query.refetch();
    void capacityQuery.refetch();
  };
  return (
    <DeviceConsolePage
      title="Computer Use 授权"
      active="computer"
      onRefresh={refresh}
      loading={query.isFetching || capacityQuery.isFetching}
    >
      {query.data?.setting && (
        <label>
          启用电脑操作{' '}
          <Switch
            aria-label="启用电脑操作"
            checked={query.data.setting.enabled}
            loading={toggle.isPending}
            disabled={!query.data.composed || query.isError}
            onChange={(value) => toggle.mutate(value)}
          />
        </label>
      )}
      {toggle.isError && <ContentState tone="error" title="开关更新失败，请刷新后重试。" />}
      {query.isPending && <ContentState title="正在加载电脑操作权限" busy />}
      {query.error && (
        <ContentState
          title="无法加载电脑操作权限"
          tone="error"
          description={
            <>
              {query.error.message}
              {query.data && '。下方显示上次读取的状态。'}
            </>
          }
          actions={
            <Button type="text" onClick={refresh} loading={query.isFetching}>
              重试
            </Button>
          }
        />
      )}
      {query.data && (
        <ComputerStatus
          status={query.data}
          capacity={capacity}
          refreshing={query.isFetching}
          refresh={refresh}
        />
      )}
    </DeviceConsolePage>
  );
}

export default TenantComputerUseGuidePage;
