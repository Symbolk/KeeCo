import { Button } from '@keeco/components/basic';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { type AgentCatalogView } from '@keeco/shared/api';
import { useAgentCatalog } from '@keeco/shared/hooks';
import type { AgentLaunchContinuation } from './agentLaunchContinuation';
import { AgentLaunchStage } from './components/AgentLaunchStage';
import { useSignedIn } from './guestAccess';

export function useAgentAvailability(key: string) {
  const signedIn = useSignedIn();
  const agentsQuery = useAgentCatalog(undefined, { enabled: signedIn });
  const agent = useMemo(
    () => (agentsQuery.data ?? []).find((item) => isEnabledAgent(item, key)),
    [key, agentsQuery.data]
  );
  return {
    agent,
    isAvailable: Boolean(agent),
    isLoading: agentsQuery.isLoading,
    isFetching: agentsQuery.isFetching,
    error: agentsQuery.error,
    refetch: agentsQuery.refetch
  };
}

export function AgentAccessUnavailable({
  agentName,
  loading,
  onRetry,
  continuation
}: {
  agentName: string;
  loading?: boolean;
  onRetry: () => void;
  continuation?: AgentLaunchContinuation;
}) {
  const { t } = useTranslation();
  return (
    <AgentLaunchStage
      agentName={agentName}
      title={t('pages.agentCenterAccess.agentNotEnabledTitle', { agentName })}
      description={t('pages.agentCenterAccess.agentNotEnabledSubtitle')}
      busy={Boolean(loading)}
      currentStep={continuation ? 2 : undefined}
      status="error"
      tone="error"
      actions={
        <Button type="primary" loading={loading} onClick={onRetry}>
          {t('pages.agentCenterAccess.recheck')}
        </Button>
      }
    />
  );
}

export type AgentEntryLoadingPhase = 'access' | 'runtime' | 'connecting';

export function AgentAccessLoading({
  agentName,
  continuation,
  phase = 'access'
}: {
  agentName?: string;
  continuation?: AgentLaunchContinuation;
  phase?: AgentEntryLoadingPhase;
}) {
  const { t } = useTranslation();
  const copy = resolveAgentEntryLoadingCopy(phase, t);
  return (
    <AgentLaunchStage
      className="agent-access-loading"
      agentName={agentName || continuation?.agentName || '智能体'}
      title={copy.title}
      description={copy.description}
      busy
      currentStep={continuation ? 2 : undefined}
      status="process"
    />
  );
}

function resolveAgentEntryLoadingCopy(
  phase: AgentEntryLoadingPhase,
  t: ReturnType<typeof useTranslation>['t']
) {
  switch (phase) {
    case 'runtime':
      return {
        title: t('pages.agentCenterAccess.checkingRuntime'),
        description: t('pages.agentCenterAccess.checkingRuntimeDescription')
      };
    case 'connecting':
      return {
        title: t('pages.agentCenterAccess.connectingEntry'),
        description: t('pages.agentCenterAccess.connectingEntryDescription')
      };
    case 'access':
      return {
        title: t('pages.agentCenterAccess.checkingAccess'),
        description: t('pages.agentCenterAccess.checkingAccessDescription')
      };
  }
}

function isEnabledAgent(agent: AgentCatalogView, key: string) {
  return (
    (agent.key === key || agent.id === key || agent.tenantAgentId === key) &&
    (agent.tenantStatus ?? agent.status) === 'enabled'
  );
}
