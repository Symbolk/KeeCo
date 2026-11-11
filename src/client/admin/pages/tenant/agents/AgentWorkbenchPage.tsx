import SessionAgentDebugConversation from '../../../../app/session/SessionAgentDebugConversation';
import { useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  AgentWorkflowAuthoring,
  resolveAgentWorkbenchKind,
  type AgentWorkflowAuthoringNavigation
} from '@keeco/plugins/builtin/authoring/client/agentWorkflow';
import { tenantRoute, useAdminRouteQuery } from '../../../routing';
import {
  agentImportStudioPath,
  agentLibraryPath,
  agentStudioPath,
  workflowCreatePath,
  workflowEditorPath,
  workflowListPath
} from './agentRoutes';

export {
  resolveAgentWorkbenchKind,
  resolveAgentWorkbenchMode
} from '@keeco/plugins/builtin/authoring/client/agentWorkflow';

export function adminAuthoringNavigation(tenantId: string): AgentWorkflowAuthoringNavigation {
  return {
    agentEditorHref: (agentId, options) => agentStudioPath(tenantId, agentId, options),
    workflowEditorHref: (workflowId) => workflowEditorPath(tenantId, workflowId),
    workflowCreateHref: workflowCreatePath(tenantId),
    agentLibraryHref: agentLibraryPath(tenantId),
    workflowLibraryHref: workflowListPath(tenantId),
    agentImportEditorHref: (kind, agentId) => agentImportStudioPath(tenantId, kind, { agentId }),
    modelRequestsHref: (agentId) => tenantRoute(tenantId, 'traces', { agentId }),
    grantHref: (agentId) => tenantRoute(tenantId, 'agent', { grant: agentId }),
    resourceLibraryHrefs: {
      models: tenantRoute(tenantId, 'models'),
      agents: agentLibraryPath(tenantId),
      workflows: workflowListPath(tenantId),
      plugins: tenantRoute(tenantId, 'plugins'),
      skills: tenantRoute(tenantId, 'skills')
    }
  };
}

/** Management-route adapter for the shared intelligent-agent/workflow editor. */
export default function AgentWorkbenchPage() {
  const { tid: tenantId } = useAdminRouteQuery();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const resourceId = searchParams.get('id')?.trim() || undefined;
  const navigation = useMemo(() => adminAuthoringNavigation(tenantId), [tenantId]);

  return (
    <AgentWorkflowAuthoring
      DebugConversation={SessionAgentDebugConversation}
      tenantId={tenantId}
      kind={resolveAgentWorkbenchKind(location.pathname)}
      resourceId={resourceId}
      surface="admin"
      navigation={navigation}
    />
  );
}
