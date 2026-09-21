import { App, Button, Typography } from 'antd';
import { ArrowLeft, CircleAlert, ExternalLink, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { AaasAgentView, AgentLaunchResult } from '@tlaic/shared/api';
import { useTranslation } from 'react-i18next';
import { useAaasAgents, useLaunchAgent } from '@tlaic/shared/hooks';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import {
  resolveAgentLaunchDestination,
  type AgentLaunchDestination,
  type AgentLaunchSummary
} from '../agentLaunchNavigation';
import { createAgentLaunchContinuation } from '../agentLaunchContinuation';
import { AgentLaunchStage } from '../components/AgentLaunchStage';
import { marketAgentsPath } from './marketRoutes';
import './AgentLaunchPage.css';

const { Text } = Typography;

type LaunchPhase = 'resolving' | 'launching' | 'redirecting' | 'external-ready' | 'failed';

interface LaunchFailure {
  message: string;
  step: number;
}

interface LaunchLocationState {
  agent?: AgentLaunchSummary;
}

interface LaunchAttempt {
  key: string;
  promise: Promise<AgentLaunchResult>;
}

const localizedFailureReasons: Record<string, string> = {
  aaas_runtime_unavailable: '智能体运行服务暂不可用',
  internal_error: '智能体启动服务暂时异常'
};

export default function AgentLaunchPage() {
  const [routeQuery] = useSearchParams();
  const location = useLocation();
  const legacySegments = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const launchIndex = legacySegments.indexOf('launch');
  const agentId =
    routeQuery.get('id')?.trim() || (launchIndex >= 0 ? legacySegments[launchIndex + 1] : '') || '';
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const agentsQuery = useAaasAgents(undefined, { enabled: signedIn });
  const launchRequest = useLaunchAgent();
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<LaunchPhase>('resolving');
  const [failure, setFailure] = useState<LaunchFailure>();
  const [externalDestination, setExternalDestination] = useState<
    Extract<AgentLaunchDestination, { kind: 'external' }> | undefined
  >();
  const launchAttemptRef = useRef<LaunchAttempt | null>(null);

  const routeSummary = (location.state as LaunchLocationState | null)?.agent;
  const accessibleAgent = useMemo(
    () => findAccessibleAgent(agentsQuery.data ?? [], agentId),
    [agentId, agentsQuery.data]
  );
  const summary =
    routeSummary?.id === agentId
      ? routeSummary
      : accessibleAgent && summaryFromView(accessibleAgent);
  const agentName = summary?.name || accessibleAgent?.name || '智能体';
  const launchAgent = launchRequest.mutateAsync;

  const failLaunch = useCallback((message: string, step: number) => {
    setFailure({ message, step });
    setExternalDestination(undefined);
    setPhase('failed');
  }, []);

  const confirmExternalDestination = useCallback(
    (destination: Extract<AgentLaunchDestination, { kind: 'external' }>) => {
      modal.confirm({
        title: '即将离开当前站点',
        content: `此智能体将跳转到外部站点 ${destination.host}，是否继续？`,
        okText: '继续前往',
        cancelText: '暂不前往',
        onOk: () => window.location.assign(destination.url)
      });
    },
    [modal]
  );

  useEffect(() => {
    let active = true;

    if (!signedIn) {
      return () => {
        active = false;
      };
    }

    if (!agentId) {
      failLaunch('智能体入口无效', 0);
      return () => {
        active = false;
      };
    }
    if (agentsQuery.isLoading) {
      setPhase('resolving');
      return () => {
        active = false;
      };
    }
    if (agentsQuery.error) {
      const message =
        agentsQuery.error instanceof Error && agentsQuery.error.message
          ? agentsQuery.error.message
          : '智能体信息读取失败，请稍后重试';
      failLaunch(message, 0);
      return () => {
        active = false;
      };
    }
    if (!accessibleAgent) {
      failLaunch('当前无法访问此智能体', 0);
      return () => {
        active = false;
      };
    }

    const attemptKey = `${agentId}:${attempt}`;
    let launchAttempt = launchAttemptRef.current;
    if (launchAttempt?.key !== attemptKey) {
      setFailure(undefined);
      setExternalDestination(undefined);
      setPhase('launching');
      launchAttempt = {
        key: attemptKey,
        promise: launchAgent(agentId)
      };
      launchAttemptRef.current = launchAttempt;
    }

    void launchAttempt.promise
      .then((result) => {
        if (!active) return;
        const destination = resolveAgentLaunchDestination(result);
        switch (destination.kind) {
          case 'internal':
            setPhase('redirecting');
            navigate(destination.to, {
              replace: true,
              state: {
                agentLaunch: createAgentLaunchContinuation(
                  accessibleAgent.id,
                  agentName,
                  Date.now(),
                  result.context.executionMode === 'platform' ? result.context : undefined
                )
              }
            });
            return;
          case 'same-origin':
            setPhase('redirecting');
            window.location.assign(destination.url);
            return;
          case 'external':
            setExternalDestination(destination);
            setPhase('external-ready');
            confirmExternalDestination(destination);
            return;
          case 'invalid':
            failLaunch('智能体入口尚未准备好', 2);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message =
          error instanceof Error && error.message ? error.message : '智能体启动失败，请稍后重试';
        failLaunch(message, 1);
      });

    return () => {
      active = false;
    };
  }, [
    accessibleAgent,
    agentName,
    agentId,
    agentsQuery.error,
    agentsQuery.isLoading,
    attempt,
    confirmExternalDestination,
    failLaunch,
    launchAgent,
    navigate,
    signedIn
  ]);

  const currentStep = resolveCurrentStep(phase, failure);
  const pending = phase === 'resolving' || phase === 'launching' || phase === 'redirecting';
  const phaseCopy = resolvePhaseCopy(phase, agentName, externalDestination?.host);
  const failureDetail = failure ? resolveFailureDetail(failure.message) : undefined;

  function retry() {
    if (pending || launchRequest.isPending) return;
    setFailure(undefined);
    setExternalDestination(undefined);
    setPhase('resolving');
    if (agentsQuery.error || !accessibleAgent) {
      void agentsQuery.refetch();
    }
    setAttempt((value) => value + 1);
  }

  const detail = failureDetail ? (
    <div className="agent-launch-error-detail" role="alert">
      <CircleAlert size={15} aria-hidden />
      <div className="agent-launch-error-copy">
        <Text className="agent-launch-error-reason">{failureDetail.reason}</Text>
        {failureDetail.code ? (
          <Text className="agent-launch-error-code">错误代码：{failureDetail.code}</Text>
        ) : null}
      </div>
    </div>
  ) : undefined;

  const failedActions =
    phase === 'failed' ? (
      <>
        <Button
          type="primary"
          icon={<RotateCcw size={15} />}
          loading={launchRequest.isPending}
          onClick={retry}
        >
          重新尝试
        </Button>
        <Button
          type="text"
          icon={<ArrowLeft size={15} />}
          onClick={() => navigate(marketAgentsPath, { replace: true })}
        >
          返回智能体中心
        </Button>
      </>
    ) : undefined;

  const externalActions =
    phase === 'external-ready' && externalDestination ? (
      <>
        <Button
          type="primary"
          icon={<ExternalLink size={15} />}
          onClick={() => confirmExternalDestination(externalDestination)}
        >
          继续前往
        </Button>
        <Button
          type="text"
          icon={<ArrowLeft size={15} />}
          onClick={() => navigate(marketAgentsPath, { replace: true })}
        >
          返回智能体中心
        </Button>
      </>
    ) : undefined;

  if (!signedIn) {
    return (
      <div className="agent-launch-page">
        <GuestAccessEmpty description={t('auth.launchAfterLogin')} />
      </div>
    );
  }

  return (
    <AgentLaunchStage
      className={`agent-launch-page agent-launch-page-${phase}`}
      agentName={agentName}
      title={phaseCopy.title}
      description={phaseCopy.description}
      busy={pending}
      currentStep={currentStep}
      status={phase === 'failed' ? 'error' : phase === 'external-ready' ? 'finish' : 'process'}
      tone={phase === 'failed' ? 'error' : phase === 'external-ready' ? 'success' : 'default'}
      detail={detail}
      actions={failedActions || externalActions}
    />
  );
}

function findAccessibleAgent(agents: AaasAgentView[], agentId: string) {
  return agents.find(
    (agent) =>
      (agent.id === agentId || agent.tenantAgentId === agentId) &&
      (agent.tenantStatus ?? agent.status) === 'enabled'
  );
}

function summaryFromView(agent: AaasAgentView): AgentLaunchSummary {
  return {
    id: agent.id,
    name: agent.name,
    subtitle: agent.subtitle || undefined,
    avatarUrl: agent.avatarUrl || undefined
  };
}

function resolveCurrentStep(phase: LaunchPhase, failure: LaunchFailure | undefined) {
  if (phase === 'failed') return failure?.step ?? 0;
  if (phase === 'resolving') return 0;
  if (phase === 'launching') return 1;
  return 2;
}

function resolvePhaseCopy(phase: LaunchPhase, agentName: string, externalHost?: string) {
  switch (phase) {
    case 'resolving':
      return {
        title: `正在确认 ${agentName}`,
        description: '正在读取智能体信息并确认当前账号的访问权限。'
      };
    case 'launching':
      return {
        title: `正在准备 ${agentName}`,
        description: `平台正在为 ${agentName} 建立安全启动会话，请稍候。`
      };
    case 'redirecting':
      return {
        title: `正在进入 ${agentName}`,
        description: `正在进入 ${agentName}。`
      };
    case 'external-ready':
      return {
        title: `${agentName} 已准备好`,
        description: externalHost
          ? `确认后将前往外部站点 ${externalHost}。`
          : '确认后将前往外部智能体站点。'
      };
    case 'failed':
      return {
        title: `${agentName} 启动失败`,
        description: '你可以重新尝试，或返回智能体中心选择其他智能体。'
      };
  }
}

function resolveFailureDetail(message: string) {
  const match = message.match(/\[([a-z][a-z0-9_.:-]*)\]\s*$/i);
  const code = match?.[1];
  const reasonWithoutCode = match ? message.slice(0, match.index).trim() : message.trim();
  const reason =
    (code && localizedFailureReasons[code]) ||
    (/[\u3400-\u9fff]/u.test(reasonWithoutCode) && reasonWithoutCode) ||
    '智能体启动服务暂时异常，请稍后重试';

  return { reason, code };
}
