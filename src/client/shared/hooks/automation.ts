import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
  type UseQueryOptions
} from '@tanstack/react-query';
import {
  automationApi,
  type AutomationEnablementRequest,
  type AutomationRun,
  type AutomationTask,
  type AutomationTaskRequest
} from '../api/automation';
import { ApiError } from '../api/errors';
import { queryKeys } from './queryKeys';

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

export function useAutomationTasks(options?: QueryOptions<AutomationTask[]>) {
  return useQuery<AutomationTask[], ApiError>({
    queryKey: queryKeys.automation.tasks(),
    queryFn: () => automationApi.listTasks(),
    ...options
  });
}

export function useAutomationRuns(taskId?: string, options?: QueryOptions<AutomationRun[]>) {
  return useQuery<AutomationRun[], ApiError>({
    queryKey: queryKeys.automation.runs(taskId ?? 'all'),
    queryFn: () => automationApi.listRuns({ taskId }),
    ...options
  });
}

export function useCreateAutomationTask(
  options?: UseMutationOptions<AutomationTask, ApiError, AutomationTaskRequest>
) {
  return useAutomationMutation<AutomationTaskRequest>(
    (body) => automationApi.createTask(body),
    options
  );
}

export function useUpdateAutomationTask(
  options?: UseMutationOptions<
    AutomationTask,
    ApiError,
    { id: string; body: AutomationTaskRequest }
  >
) {
  return useAutomationMutation<{ id: string; body: AutomationTaskRequest }>(
    ({ id, body }) => automationApi.updateTask(id, body),
    options
  );
}

export function useSetAutomationTaskEnabled(
  options?: UseMutationOptions<AutomationTask, ApiError, AutomationEnablementRequest>
) {
  return useAutomationMutation<AutomationEnablementRequest>(
    (request) => automationApi.setTaskEnabled(request),
    options
  );
}

export function useDeleteAutomationTask(
  options?: UseMutationOptions<{ deleted: boolean; id: string }, ApiError, string>
) {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: boolean; id: string }, ApiError, string>({
    ...options,
    mutationFn: (id) => automationApi.deleteTask(id),
    onSuccess: async (result, variables, context, mutationContext) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.all });
      await options?.onSuccess?.(result, variables, context, mutationContext);
    }
  });
}

function useAutomationMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<AutomationTask>,
  options?: UseMutationOptions<AutomationTask, ApiError, TVariables>
) {
  const queryClient = useQueryClient();
  return useMutation<AutomationTask, ApiError, TVariables>({
    ...options,
    mutationFn,
    onSuccess: async (task, variables, context, mutationContext) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.all });
      await options?.onSuccess?.(task, variables, context, mutationContext);
    }
  });
}
