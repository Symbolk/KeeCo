import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AgentWorkflowAuthoring,
  type AgentWorkflowAuthoringNavigation,
  type WorkbenchKind
} from '@tlaic/shared/authoring/agentWorkflow';
import { useAuth } from '@tlaic/shared/auth';
import {
  marketAgentEditorHref,
  marketAgentsPath,
  marketModelsPath,
  marketPluginsPath,
  marketSkillsPath,
  marketWorkflowCreateHref,
  marketWorkflowEditorHref,
  marketWorkflowsPath
} from './marketRoutes';

export function marketplaceAuthoringNavigation(): AgentWorkflowAuthoringNavigation {
  return {
    agentEditorHref: (agentId, options) => {
      const href = marketAgentEditorHref(agentId);
      if (!options?.publish) return href;
      return `${href}&publish=1`;
    },
    workflowEditorHref: marketWorkflowEditorHref,
    workflowCreateHref: marketWorkflowCreateHref(),
    agentLibraryHref: marketAgentsPath,
    workflowLibraryHref: marketWorkflowsPath,
    resourceLibraryHrefs: {
      models: marketModelsPath,
      agents: marketAgentsPath,
      workflows: marketWorkflowsPath,
      plugins: marketPluginsPath,
      skills: marketSkillsPath
    }
  };
}

/** Marketplace-route adapter for the shared create/edit authoring workbench. */
export default function MarketAuthoringPage({ kind }: { kind: WorkbenchKind }) {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const resourceId = searchParams.get('id')?.trim() || undefined;
  const navigation = useMemo(marketplaceAuthoringNavigation, []);

  return (
    <AgentWorkflowAuthoring
      tenantId={user?.tenantId ?? ''}
      kind={kind}
      resourceId={resourceId}
      surface="market"
      navigation={navigation}
    />
  );
}
