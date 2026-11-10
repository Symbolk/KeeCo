import { useQuery } from '@tanstack/react-query';
import { workflowInstallationApi, type WorkflowInstallation } from '../api/workflowInstallations';
import type { ApiError } from '../api/errors';
import { queryKeys } from './queryKeys';

export function useWorkflowInstallations(options: { enabled?: boolean } = {}) {
  return useQuery<WorkflowInstallation[], ApiError>({
    queryKey: queryKeys.agentLifecycle.workflowInstallations,
    queryFn: ({ signal }) => workflowInstallationApi.list(signal),
    ...options
  });
}
