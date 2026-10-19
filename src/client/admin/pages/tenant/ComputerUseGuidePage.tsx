import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Space, Steps, Tag, Typography } from '@keeco/components/basic';
import { CopyableText } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { RefreshCcw } from 'lucide-react';
import { computerUseApi, type ComputerUseStatus } from '../../../shared/api/interactions';
import './ComputerUseGuidePage.css';

/**
 * Computer Use 权限引导页（2026-10-17 slice ①）。
 *
 * 数据全部来自 GET /api/v1/interactions/computer-use/status 的三层真话：
 * - 驱动 pin：boot 时对 config 钉住的 binary 的 sha256 校验结论（操作员
 *   修 YAML / 重装驱动，不是用户系统权限问题）；
 * - 组合事实：插件是否真的挂上（附件/账号目录平面缺失是部署事实）；
 * - macOS TCC：provider 经驱动本身的只读活探测（check_permissions，
 *   5s 缓存）——Accessibility 与 Screen Recording 是否授予该 binary。
 *
 * 引导步骤只指向用户自己的系统设置；本页面与后端绝不代用户开启系统
 * 权限（不代授权是既定边界）。请求失败时诚实呈现错误，绝不渲染
 * “一切正常”的假状态。
 */
const { Text } = Typography;

const PERMISSION_LABELS: Record<string, string> = {
  accessibility: '辅助功能（Accessibility）',
  screen_capture: '屏幕录制（Screen Recording）',
  input_monitoring: '输入监控（Input Monitoring）',
  notifications: '通知（Notifications）',
  filesystem_scoped: '受限文件访问',
  other: '其他'
};

const STATE_COLORS: Record<string, string> = {
  granted: 'success',
  denied: 'error',
  prompt: 'warning',
  not_applicable: 'default',
  unknown: 'default'
};

const STATE_LABELS: Record<string, string> = {
  granted: '已授予',
  denied: '已拒绝',
  prompt: '待授权',
  not_applicable: '不适用',
  unknown: '未知（探测失败）'
};

export default function TenantComputerUseGuidePage() {
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await computerUseApi.status());
    } catch (cause) {
      setStatus(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const driver = status?.driver ?? null;
  const capabilities = status?.capabilities ?? null;
  const binaryPath = driver?.binaryPath ?? '';
  const brandedHost =
    status?.permissionHost?.name === 'KeeComputerUse' &&
    status.permissionHost.settingsUrl === 'keeco-computer-use://permissions';
  const permissionsConfirmed =
    !!capabilities &&
    !status?.probeError &&
    ['accessibility', 'screen_capture'].every((permission) =>
      capabilities.permissionStates.some(
        (entry) => entry.permission === permission && entry.state === 'granted'
      )
    );
  // TCC 引导只在有真实 binary 可授权时才有意义（未配置/未过校验时授了也
  // 不会被这个部署使用——先修 pin 再谈权限）。
  const tccGuideRelevant = driver !== null && driver.verified;
  const pendingPermissions = (capabilities?.permissionStates ?? []).filter(
    (entry) => entry.state !== 'granted' && entry.state !== 'not_applicable'
  );

  return (
    <ProPageContainer surface="admin" className="tenant-computer-use-guide-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space>
          <Button icon={<RefreshCcw size={14} />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
          <Text type="secondary">
            TCC 状态为经驱动本身的只读活探测（约 5 秒缓存）；授权后刷新即可复检，无需重启后端。
          </Text>
        </Space>

        {error ? (
          <Alert
            type="error"
            showIcon
            message="无法加载 Computer Use 状态"
            description={`${error}——此时不展示任何“正常”状态。`}
          />
        ) : status ? (
          <>
            {!status.configured ? (
              <Alert
                type="info"
                showIcon
                message="本部署未配置 Computer Use"
                description={
                  <Space direction="vertical" size={4}>
                    <span>
                      在服务端 config/local.yaml 的 computerUse 段声明钉住的驱动（driverBinary、
                      driverVersion、driverSha256 三项必填，sha256 为在盘 binary 的 sha256
                      小写十六进制）。配置并重启后，本页才会出现驱动与 TCC 引导。
                    </span>
                    <span>computer.* 工具在未配置时如实回答 provider_missing，不会假装可用。</span>
                  </Space>
                }
              />
            ) : null}

            {status.configured && driver && !driver.verified ? (
              <Alert
                type="error"
                showIcon
                message="驱动未通过校验，computer.* 家族未挂载"
                description={`${driver.failure ?? '未知原因'}——请核对 config/local.yaml 中 computerUse.driverSha256 与在盘 binary 是否一致（重装驱动后需更新钉值）。修复前不进入 TCC 授权步骤。`}
              />
            ) : null}

            {status.configured && driver?.verified && !status.composed ? (
              <Alert
                type="warning"
                showIcon
                message="驱动已校验，但 computer.* 家族未完成组合"
                description={
                  (status.composeBlockers ?? ['附件或账号目录平面缺失']).join('；') +
                  '——这是部署事实，修复后重启后端即可。'
                }
              />
            ) : null}

            {status.probeError ? (
              <Alert
                type="warning"
                showIcon
                message="能力探测失败"
                description={`${status.probeError}——以下不展示任何能力或权限状态。`}
              />
            ) : null}

            <div className="cu-guide-grid">
              <div className="cu-guide-card">
                <Text strong>驱动安装（pin 校验）</Text>
                <div className="cu-guide-lines">
                  <span>
                    状态：
                    {driver ? (
                      driver.verified ? (
                        <Tag color="success">已校验</Tag>
                      ) : (
                        <Tag color="error">校验失败</Tag>
                      )
                    ) : (
                      <Tag>未配置</Tag>
                    )}
                  </span>
                  {driver ? (
                    <>
                      <span>
                        版本：<Tag>{driver.version}</Tag>
                      </span>
                      <span>
                        路径：
                        <CopyableText value={binaryPath} code ellipsis />
                      </span>
                      <span>
                        sha256：
                        <CopyableText value={driver.sha256} code ellipsis />
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
              <div className="cu-guide-card">
                <Text strong>macOS TCC 权限（活探测）</Text>
                <div className="cu-guide-lines">
                  {capabilities && capabilities.permissionStates.length > 0 ? (
                    capabilities.permissionStates.map((entry) => (
                      <span key={entry.permission} className="cu-guide-row">
                        <span>{PERMISSION_LABELS[entry.permission] ?? entry.permission}</span>
                        <Tag color={STATE_COLORS[entry.state] ?? 'default'}>
                          {STATE_LABELS[entry.state] ?? entry.state}
                        </Tag>
                      </span>
                    ))
                  ) : (
                    <Text type="secondary">
                      {status.composed ? '该 provider 未申报宿主权限' : '未组合——无探测来源'}
                    </Text>
                  )}
                  {capabilities && !capabilities.available ? (
                    <Text type="warning">{capabilities.availabilityReason ?? '能力不可用'}</Text>
                  ) : null}
                </div>
              </div>
              <div className="cu-guide-card">
                <Text strong>能力摘要</Text>
                <div className="cu-guide-lines">
                  {capabilities ? (
                    <>
                      <span>
                        provider：<Tag>{capabilities.providerId}</Tag>
                        <Tag>{capabilities.providerVersion}</Tag>
                        <Tag>
                          {capabilities.platform.os}/{capabilities.platform.arch}
                        </Tag>
                      </span>
                      <span>
                        可用性：
                        {capabilities.available ? (
                          <Tag color="success">available</Tag>
                        ) : (
                          <Tag color="error">unavailable</Tag>
                        )}
                      </span>
                      <span>表面：{capabilities.surfaceKinds.join(' / ')}</span>
                      <span>观察：{capabilities.observationModes.join(' / ')}</span>
                      <span>动作：{capabilities.actions.join(' / ')}</span>
                    </>
                  ) : (
                    <Text type="secondary">未组合——无能力申报</Text>
                  )}
                </div>
              </div>
            </div>

            {tccGuideRelevant ? (
              <>
                {brandedHost ? (
                  <Space direction="vertical" size={4}>
                    <a href="keeco-computer-use://permissions">打开本机 KeeComputerUse 权限设置</a>
                    <Text type="secondary">
                      请在实际执行 Computer Use 的 Mac 上点击。KeeComputerUse
                      会申请权限并打开系统设置，由您开启开关。 如果浏览器提示打开应用，请选择
                      KeeComputerUse；宿主未安装时，请先完成安装。
                    </Text>
                  </Space>
                ) : null}
                <Steps
                  direction="vertical"
                  size="small"
                  current={permissionsConfirmed ? 3 : 1}
                  items={[
                    {
                      title: '打开系统设置',
                      description: (
                        <span>
                          在运行 KeeCo 后端（驱动所在）的这台 macOS 机器上：系统设置 →
                          隐私与安全性。
                        </span>
                      )
                    },
                    {
                      title: '授予辅助功能（Accessibility）',
                      description: (
                        <span>
                          在「辅助功能」列表添加并开启
                          {brandedHost ? ' KeeComputerUse' : '驱动程序：'}
                          {brandedHost ? null : <CopyableText value={binaryPath} code ellipsis />}
                          （若列表已有同名条目，确认其开关为开启）
                        </span>
                      )
                    },
                    {
                      title: '授予屏幕录制（Screen Recording）',
                      description: (
                        <span>
                          在「屏幕录制」列表开启{brandedHost ? ' KeeComputerUse' : '同一驱动程序：'}
                          {brandedHost ? null : <CopyableText value={binaryPath} code ellipsis />}
                        </span>
                      )
                    },
                    {
                      title: '回到本页刷新复检',
                      description: permissionsConfirmed
                        ? '两项权限均已授予；工具是否可用还需确认上方组合与能力状态。'
                        : !capabilities || status.probeError
                          ? '尚未取得有效权限状态，请刷新复检。'
                          : `待授权项：${pendingPermissions
                              .map(
                                (entry) => PERMISSION_LABELS[entry.permission] ?? entry.permission
                              )
                              .join('、')}。授权是你在系统设置里的操作；本系统不会也不代你开启。`
                    }
                  ]}
                />
              </>
            ) : null}
          </>
        ) : loading ? (
          <Text type="secondary">加载中…</Text>
        ) : null}
      </Space>
    </ProPageContainer>
  );
}
