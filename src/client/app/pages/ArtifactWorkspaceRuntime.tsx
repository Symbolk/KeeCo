import { Alert, Button, Flex, Result } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedExperienceSurface } from '@tlaic/shared/agent';
import { createClientCorrelationToken, type AgentExecutionView } from '@tlaic/shared/api';
import {
  useAgentExecution,
  useAgentExecutionResult,
  useTriggerAgentExecution
} from '@tlaic/shared/hooks';
import { WorkspaceSurfaceBody } from './WorkspaceSurfaceBody';
import { resolveArtifactWorkspace } from './artifactWorkspaceRoute';
import StartingView from './states/StartingView';

interface ArtifactWorkspaceRuntimeProps {
  runtimeSessionId: string;
  triggerId: string;
  triggerKind: 'conversation' | 'http' | 'manual';
  surface: ResolvedExperienceSurface;
}

const failedStatuses = new Set(['failed', 'cancelled', 'dead_letter']);

/**
 * Opens a declared Artifact workspace without exposing the platform-native
 * prompt form. AgentExecution remains the authority that resolves the live
 * Sandbox and ServiceRoute; the browser never invents a container target.
 */
export function ArtifactWorkspaceRuntime({
  runtimeSessionId,
  triggerId,
  triggerKind,
  surface
}: ArtifactWorkspaceRuntimeProps) {
  const [attempt, setAttempt] = useState(0);
  const [requestScope] = useState(createArtifactWorkspaceRequestScope);
  const [admitted, setAdmitted] = useState<AgentExecutionView>();
  const [executionId, setExecutionId] = useState<string>();
  const requestedKey = useRef<string | undefined>(undefined);
  const trigger = useTriggerAgentExecution();
  const execution = useAgentExecution(executionId, { enabled: Boolean(executionId) });
  const current = execution.data ?? admitted;
  const status = current?.status;
  const result = useAgentExecutionResult(executionId, { enabled: status === 'succeeded' });
  const requestKey = useMemo(
    () => `app:workspace:${runtimeSessionId}:${surface.id}:${requestScope}:${attempt}`,
    [attempt, requestScope, runtimeSessionId, surface.id]
  );

  useEffect(() => {
    if (requestedKey.current === requestKey) return;
    requestedKey.current = requestKey;
    setAdmitted(undefined);
    setExecutionId(undefined);
    void trigger
      .mutateAsync({
        runtimeSessionId,
        triggerId,
        kind: triggerKind,
        requestKey,
        payload: {
          action: 'open_workspace',
          surfaceId: surface.id,
          serviceName: surface.serviceName,
          path: surface.servicePath
        }
      })
      .then((value) => {
        setAdmitted(value);
        setExecutionId(value.id);
      })
      .catch(() => undefined);
  }, [requestKey, runtimeSessionId, surface, trigger.mutateAsync, triggerId, triggerKind]);

  const retry = () => setAttempt((value) => value + 1);

  if (trigger.error && !current) {
    return (
      <Result
        status="error"
        title="无法打开智能体工作区"
        subTitle={trigger.error.message}
        extra={
          <Button type="primary" onClick={retry}>
            重试
          </Button>
        }
      />
    );
  }

  if (!current || !status || !['succeeded', ...failedStatuses].includes(status)) {
    return <StartingView starting errorMessage={undefined} onRetry={retry} />;
  }

  if (failedStatuses.has(status)) {
    return (
      <Result
        status="error"
        title="智能体工作区启动失败"
        subTitle={current.failureCode || `AgentExecution ${status}`}
        extra={
          <Button type="primary" onClick={retry}>
            重新启动
          </Button>
        }
      />
    );
  }

  if (result.error) {
    return (
      <Alert
        type="error"
        showIcon
        title="工作区入口解析失败"
        description={result.error.message}
        action={<Button onClick={() => void result.refetch()}>重试</Button>}
      />
    );
  }

  if (!result.data) {
    return <StartingView starting onRetry={retry} />;
  }

  const workspace = resolveArtifactWorkspace(result.data.payload, surface);
  if (!workspace?.ok) {
    return (
      <Result
        status="error"
        title="沙箱展示面不可用"
        subTitle={workspace?.message || 'AgentExecution 未返回工作区 ServiceRoute。'}
        extra={<Button onClick={() => void result.refetch()}>重新解析</Button>}
      />
    );
  }

  return (
    <Flex vertical style={{ minHeight: '100%', minWidth: 0, width: '100%' }}>
      <WorkspaceSurfaceBody
        surface={surface}
        unifiedState="running"
        stableUrl={workspace.stableUrl}
        embeddedUrl={workspace.embeddedUrl}
        desiredRunning
        onActivity={() => execution.refetch()}
        onRetry={() => void result.refetch()}
      />
    </Flex>
  );
}

function createArtifactWorkspaceRequestScope(): string {
  return createClientCorrelationToken();
}
