import {
  tryResolveExperienceSurfaces,
  tryResolveServiceRouteTarget,
  WorkspaceEmbeddedFrame,
  type ResolvedExperienceSurface
} from '@keeco/plugins/builtin/sessions/client';
import type { AvailableAgentGrant, PlatformJsonValue } from '@keeco/shared/api';
import { createClientCorrelationToken, getActiveTenantScope } from '@keeco/shared/api';
import {
  useAgentExecution,
  useAgentExecutionResult,
  useCancelAgentExecution,
  useTriggerAgentExecution
} from '@keeco/plugins/builtin/sessions/client/hooks/executions';
import { useLaunchAgent } from '@keeco/plugins/builtin/agents/client/hooks/catalog';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  Alert,
  Button,
  Empty,
  Flex,
  Result,
  Space,
  Spin,
  Tag,
  Typography
} from '@keeco/components/basic';
import { ExternalLink, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

const { Text } = Typography;

const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'dead_letter']);

export interface SandboxRuntimeWorkspacePanelProps {
  grant: AvailableAgentGrant;
  onReadyChange?: (ready: boolean) => void;
}

type ArtifactWorkspaceResolution =
  { ok: true; stableUrl: string; embeddedUrl: string } | { ok: false; message: string };

function statusLabel(status: string | undefined) {
  switch (status) {
    case 'queued':
    case 'admitted':
    case 'running':
      return '启动中';
    case 'succeeded':
      return '已就绪';
    case 'failed':
    case 'dead_letter':
      return '失败';
    case 'cancelled':
      return '已取消';
    default:
      return undefined;
  }
}

function resolveArtifactWorkspace(
  payload: PlatformJsonValue,
  surface: ResolvedExperienceSurface
): ArtifactWorkspaceResolution | null {
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') return null;
  const sandboxId = payload.sandboxId;
  const serviceName = payload.serviceName;
  if (sandboxId === undefined && serviceName === undefined) return null;
  if (
    typeof sandboxId !== 'string' ||
    !/^[A-Za-z0-9]{12}$/.test(sandboxId) ||
    typeof serviceName !== 'string' ||
    !/^[a-z][a-z0-9-]{0,62}$/.test(serviceName) ||
    payload.ready !== true ||
    serviceName !== surface.serviceName
  ) {
    return {
      ok: false,
      message: '工作区身份不完整，请重试启动。'
    };
  }
  const routes = payload.routes;
  if (
    !Array.isArray(routes) ||
    !routes.some(
      (route) =>
        route &&
        !Array.isArray(route) &&
        typeof route === 'object' &&
        route.serviceName === serviceName &&
        route.state === 'active'
    )
  ) {
    return { ok: false, message: '工作区服务尚未就绪，请稍后重试。' };
  }
  const tenantScope = getActiveTenantScope();
  const scopeQuery = tenantScope ? `?tid=${encodeURIComponent(tenantScope)}` : '';
  const stableUrl = `/api/self/v1/workspace/sandboxes/${encodeURIComponent(sandboxId)}/services/${encodeURIComponent(serviceName)}/${scopeQuery}`;
  const target = tryResolveServiceRouteTarget({ launchTargetUrl: stableUrl, surface });
  if (!target.ok) return { ok: false, message: '工作区地址不可用。' };
  return { ok: true, ...target.value };
}

export function SandboxRuntimeWorkspacePanel({
  grant,
  onReadyChange
}: SandboxRuntimeWorkspacePanelProps) {
  const resolution = useMemo(
    () => tryResolveExperienceSurfaces(grant.grant.grantId, grant.release.surfaces),
    [grant.grant.grantId, grant.release.surfaces]
  );
  const surface = resolution.ok ? resolution.value.active : undefined;

  const launch = useLaunchAgent();
  const trigger = useTriggerAgentExecution();
  const cancel = useCancelAgentExecution();
  const [executionId, setExecutionId] = useState<string>();
  const execution = useAgentExecution(executionId, { enabled: Boolean(executionId) });
  const current = execution.data ?? trigger.data;
  const status = current?.status;
  const running = Boolean(status && !terminalStatuses.has(status));
  const starting = launch.isPending || trigger.isPending || running;
  const result = useAgentExecutionResult(executionId, {
    enabled: status === 'succeeded'
  });
  const artifactWorkspace =
    surface && result.data ? resolveArtifactWorkspace(result.data.payload, surface) : null;
  const readyWorkspace =
    status === 'succeeded' && surface && artifactWorkspace?.ok ? artifactWorkspace : null;
  const workspaceReady = Boolean(readyWorkspace);
  const canStart = Boolean(surface) && !starting;

  useEffect(() => {
    onReadyChange?.(workspaceReady);
    return () => onReadyChange?.(false);
  }, [onReadyChange, workspaceReady]);

  async function startWorkspace() {
    if (!surface) return;
    setExecutionId(undefined);
    const launched = await launch.mutateAsync(grant.grant.grantId);
    if (launched.targetKind !== 'installation' && launched.context.targetKind !== 'installation') {
      throw new Error('当前安装不可启动工作区');
    }
    const { runtimeSessionId, triggerId, triggerKind } = launched.context;
    if (!runtimeSessionId || !triggerId || !triggerKind) {
      throw new Error('启动信息不完整，请重试');
    }
    const kind =
      triggerKind === 'conversation' || triggerKind === 'http' || triggerKind === 'manual'
        ? triggerKind
        : 'manual';
    const nonce = createClientCorrelationToken();
    const admitted = await trigger.mutateAsync({
      runtimeSessionId,
      triggerId,
      kind,
      requestKey: `admin-workspace:${grant.grant.grantId}:${nonce}`,
      payload: {}
    });
    setExecutionId(admitted.id);
  }

  async function cancelExecution() {
    if (!current || terminalStatuses.has(current.status) || cancel.isPending) return;
    await cancel.mutateAsync({
      executionId: current.id,
      expectedVersion: current.version
    });
  }

  if (!resolution.ok) {
    return (
      <Result
        status="warning"
        title="工作区不可用"
        subTitle="当前发布未配置可嵌入的工作区展示面。"
      />
    );
  }

  const label = statusLabel(status);
  const failureMessage =
    launch.error?.message ||
    trigger.error?.message ||
    cancel.error?.message ||
    result.error?.message ||
    (status === 'failed' || status === 'dead_letter'
      ? current?.failureCode || '工作区启动失败'
      : undefined) ||
    (status === 'succeeded' && artifactWorkspace && !artifactWorkspace.ok
      ? artifactWorkspace.message
      : undefined);

  return (
    <Flex vertical gap={12} className="agent-sandbox-runtime" aria-label="运行工作区">
      {readyWorkspace && surface ? (
        <Flex justify="space-between" align="center" gap={8} wrap="wrap">
          <Space size={8} wrap>
            <Text strong>{surface.title || '工作区'}</Text>
            <Tag color="success">运行中</Tag>
          </Space>
          <Space wrap>
            <Button
              href={readyWorkspace.stableUrl}
              target="_blank"
              rel="noreferrer"
              icon={<ExternalLink size={14} />}
            >
              新窗口打开
            </Button>
            <Button
              icon={<RotateCcw size={14} />}
              loading={starting}
              onClick={() => void startWorkspace().catch(() => undefined)}
            >
              重新启动
            </Button>
          </Space>
        </Flex>
      ) : null}

      {readyWorkspace && surface ? (
        <div className="agent-sandbox-runtime-frame">
          <WorkspaceEmbeddedFrame
            title={surface.title}
            serviceName={surface.serviceName}
            stableUrl={readyWorkspace.stableUrl}
            embeddedUrl={readyWorkspace.embeddedUrl}
            presentation={surface.presentation}
            onActivity={() => execution.refetch()}
          />
        </div>
      ) : null}

      {!readyWorkspace && starting ? (
        <div className="agent-sandbox-runtime-state">
          <Result
            icon={<Spin size="large" />}
            title="正在启动工作区"
            subTitle={label ? `当前状态：${label}` : '正在准备运行环境'}
            extra={
              running && current ? (
                <ConfirmActionButton
                  icon={<Square size={14} />}
                  loading={cancel.isPending}
                  onConfirm={() => cancelExecution()}
                >
                  取消
                </ConfirmActionButton>
              ) : null
            }
          />
        </div>
      ) : null}

      {!readyWorkspace && !starting && failureMessage ? (
        <div className="agent-sandbox-runtime-state">
          <Result
            status="error"
            title="工作区启动失败"
            subTitle={failureMessage}
            extra={
              <Button
                type="primary"
                icon={<RotateCcw size={14} />}
                onClick={() => void startWorkspace().catch(() => undefined)}
              >
                重试
              </Button>
            }
          />
        </div>
      ) : null}

      {!readyWorkspace && !starting && !failureMessage ? (
        <div className="agent-sandbox-runtime-state">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <Flex vertical gap={4} align="center">
                <Text strong>{surface?.title || '工作区'}</Text>
              </Flex>
            }
          >
            <Button
              type="primary"
              size="large"
              icon={<Play size={16} />}
              disabled={!canStart}
              onClick={() => void startWorkspace().catch(() => undefined)}
            >
              启动工作区
            </Button>
          </Empty>
        </div>
      ) : null}

      {cancel.error && readyWorkspace ? (
        <Alert type="error" showIcon title="取消失败" description={cancel.error.message} />
      ) : null}
    </Flex>
  );
}
