import { useSurfaceSignal } from '../pluginUI';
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
  const lifetime = useSurfaceSignal();
  return useQuery<AutomationTask[], ApiError>({
    queryKey: queryKeys.automation.tasks(),
    queryFn: ({ signal }) =>
      automationApi.listTasks(undefined, {
        signal: lifetime ? AbortSignal.any([signal, lifetime]) : signal
      }),
    ...options
  });
}

export function useAutomationRuns(taskId?: string, options?: QueryOptions<AutomationRun[]>) {
  const lifetime = useSurfaceSignal();
  return useQuery<AutomationRun[], ApiError>({
    queryKey: queryKeys.automation.runs(taskId ?? 'all'),
    queryFn: ({ signal }) =>
      automationApi.listRuns(
        { taskId },
        { signal: lifetime ? AbortSignal.any([signal, lifetime]) : signal }
      ),
    ...options
  });
}

export function useCreateAutomationTask(
  options?: UseMutationOptions<AutomationTask, ApiError, AutomationTaskRequest>
) {
  const signal = useSurfaceSignal();
  return useAutomationMutation<AutomationTaskRequest>(
    (body) => automationApi.createTask(body, { signal }),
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
  const signal = useSurfaceSignal();
  return useAutomationMutation<{ id: string; body: AutomationTaskRequest }>(
    ({ id, body }) => automationApi.updateTask(id, body, { signal }),
    options
  );
}

export function useSetAutomationTaskEnabled(
  options?: UseMutationOptions<AutomationTask, ApiError, AutomationEnablementRequest>
) {
  const signal = useSurfaceSignal();
  return useAutomationMutation<AutomationEnablementRequest>(
    (request) => automationApi.setTaskEnabled(request, { signal }),
    options
  );
}

export function useDeleteAutomationTask(
  options?: UseMutationOptions<{ deleted: boolean; id: string }, ApiError, string>
) {
  const signal = useSurfaceSignal();
  const queryClient = useQueryClient();
  return useMutation<{ deleted: boolean; id: string }, ApiError, string>({
    ...options,
    mutationFn: (id) => automationApi.deleteTask(id, { signal }),
    onSuccess: async (result, variables, context, mutationContext) => {
      signal?.throwIfAborted();
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.all });
      if (signal?.aborted) return;
      await options?.onSuccess?.(result, variables, context, mutationContext);
    }
  });
}

function useAutomationMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<AutomationTask>,
  options?: UseMutationOptions<AutomationTask, ApiError, TVariables>
) {
  const signal = useSurfaceSignal();
  const queryClient = useQueryClient();
  return useMutation<AutomationTask, ApiError, TVariables>({
    ...options,
    mutationFn,
    onSuccess: async (task, variables, context, mutationContext) => {
      signal?.throwIfAborted();
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.all });
      if (signal?.aborted) return;
      await options?.onSuccess?.(task, variables, context, mutationContext);
    }
  });
}
