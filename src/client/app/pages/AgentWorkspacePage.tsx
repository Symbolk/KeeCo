import { Button, Flex, Tabs } from '@keeco/components/basic';
import { useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { AvailableAgentGrant } from '@keeco/shared/api';
import {
  tryResolveExperienceSurfaces,
  type ExperienceResolution,
  type ExperienceResolutionResult
} from '@keeco/shared/agent';
import { useTranslation } from 'react-i18next';
import { useSelfAgentGrants } from '@keeco/shared/hooks';
import { ContentState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import FailedView from './states/FailedView';
import { ArtifactWorkspaceRuntime } from './ArtifactWorkspaceRuntime';
import { PlatformAgentRuntime } from './PlatformAgentRuntime';
import StartingView from './states/StartingView';
import { useManagedWorkspaceRuntime } from './useManagedWorkspaceRuntime';

export default function AgentWorkspacePage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const legacySegments = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const installationId = searchParams.get('installation')?.trim() || legacySegments[1] || '';
  const surfaceId = searchParams.get('surface')?.trim() || legacySegments[2] || undefined;
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const installationsQuery = useSelfAgentGrants(undefined, { enabled: signedIn });
  const installation = useMemo(
    () => (installationsQuery.data ?? []).find((item) => item.grant.grantId === installationId),
    [installationId, installationsQuery.data]
  );

  if (!signedIn) {
    return (
      <ProPageContainer>
        <GuestAccessEmpty description={t('auth.workspaceAfterLogin')} />
      </ProPageContainer>
    );
  }

  if (installationsQuery.isLoading) {
    return (
      <ProPageContainer>
        <ContentState busy title="正在加载工作区…" />
      </ProPageContainer>
    );
  }

  if (installationsQuery.isError) {
    return (
      <ProPageContainer>
        <ContentState
          tone="error"
          title="无法加载智能体安装信息"
          actions={
            <Button type="text" onClick={() => void installationsQuery.refetch()}>
              重试
            </Button>
          }
        />
      </ProPageContainer>
    );
  }

  if (!installation) {
    return (
      <ProPageContainer>
        <ContentState
          title="工作区不可用"
          description="未找到可见的安装记录，或当前账号无权访问该智能体。"
          actions={<Link to="/market/agents">返回智能体目录</Link>}
        />
      </ProPageContainer>
    );
  }

  const resolution = tryResolveExperienceSurfaces(
    installation.grant.grantId,
    installation.release.surfaces,
    surfaceId
  );
  if (!resolution.ok) {
    return <ExperienceSpecErrorBoundary result={resolution} />;
  }

  return (
    <AgentWorkspaceRuntime
      installation={installation}
      resolution={resolution.value}
      hasCompletedLaunchContext={Boolean(
        searchParams.get('runtimeSessionId')?.trim() ||
        searchParams.get('runtime_session_id')?.trim()
      )}
    />
  );
}

function ExperienceSpecErrorBoundary({ result }: { result: ExperienceResolutionResult }) {
  if (result.ok) return null;
  const preferredMissing = result.code === 'preferred_surface_missing';
  return (
    <ProPageContainer>
      <ContentState
        tone="warning"
        title={preferredMissing ? '所选页面不可用' : '工作区配置有误'}
        description={
          preferredMissing
            ? '这个智能体未提供所选页面，请返回目录选择其他入口。'
            : '无法打开这个智能体的工作区，请联系发布者检查配置。'
        }
        actions={<Link to="/market/agents">返回智能体目录</Link>}
      />
    </ProPageContainer>
  );
}

function AgentWorkspaceRuntime({
  installation,
  resolution,
  hasCompletedLaunchContext
}: {
  installation: AvailableAgentGrant;
  resolution: ExperienceResolution;
  hasCompletedLaunchContext: boolean;
}) {
  const [activeSurfaceId, setActiveSurfaceId] = useState(resolution.active.id);
  const activeSurface =
    resolution.surfaces.find((item) => item.id === activeSurfaceId) ?? resolution.active;
  const agentID = installation.grant.grantId;
  const { launchResult, launchPending, failed, failureCode, retry } = useManagedWorkspaceRuntime(
    agentID,
    undefined,
    hasCompletedLaunchContext
  );
  const runtimeRevisionId = launchResult?.context.runtimeRevisionId;
  const runtimeRevisionDigest = launchResult?.context.runtimeRevisionDigest;
  const runtimeSessionId = launchResult?.context.runtimeSessionId;
  const triggerId = launchResult?.context.triggerId;
  const triggerKind = launchResult?.context.triggerKind;

  if (!launchResult && !failed) {
    return <StartingView starting={launchPending} onRetry={retry} />;
  }
  if (failed) {
    return <FailedView degraded={false} failureCode={failureCode} />;
  }
  if (runtimeRevisionId && runtimeRevisionDigest && runtimeSessionId && triggerId && triggerKind) {
    return (
      <Flex
        vertical
        gap="small"
        style={{ height: '100%', minHeight: 0, minWidth: 0, width: '100%', overflow: 'auto' }}
      >
        {resolution.surfaces.length > 1 ? (
          <Tabs
            activeKey={activeSurface.id}
            onChange={setActiveSurfaceId}
            items={resolution.surfaces.map((surface) => ({
              key: surface.id,
              label: surface.title,
              children: null
            }))}
          />
        ) : null}
        {activeSurface.serviceName ? (
          <ArtifactWorkspaceRuntime
            runtimeSessionId={runtimeSessionId}
            triggerId={triggerId}
            triggerKind={triggerKind}
            surface={activeSurface}
          />
        ) : (
          <PlatformAgentRuntime
            title={activeSurface.title}
            runtimeRevisionId={runtimeRevisionId}
            runtimeRevisionDigest={runtimeRevisionDigest}
            runtimeSessionId={runtimeSessionId}
            triggerId={triggerId}
            triggerKind={triggerKind}
            surface={activeSurface}
          />
        )}
      </Flex>
    );
  }
  return <FailedView degraded={false} failureCode="agent_runtime_context_incomplete" />;
}
