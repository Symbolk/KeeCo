import { useQuery } from '@tanstack/react-query';
import { workflowInstallationApi } from '@keeco/plugins/builtin/workflows/client/api/workflowInstallations';
import { type WorkflowInstallation } from '@keeco/shared/api/types/workflowInstallations';
import type { ApiError } from '@keeco/shared/api/errors';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';

export function useWorkflowInstallations(options: { enabled?: boolean } = {}) {
  return useQuery<WorkflowInstallation[], ApiError>({
    queryKey: queryKeys.agentLifecycle.workflowInstallations,
    queryFn: ({ signal }) => workflowInstallationApi.list(signal),
    ...options
  });
}
