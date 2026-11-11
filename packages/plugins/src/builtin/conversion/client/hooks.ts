import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
  type UseQueryOptions
} from '@tanstack/react-query';
import { conversionApi } from '@keeco/plugins/builtin/conversion/client/api/conversion';
import { type ConversionJob, type ConversionJobRequest } from '@keeco/shared/api/types/conversion';
import { ApiError } from '@keeco/shared/api/errors';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

export function useConversionJobs(options?: QueryOptions<ConversionJob[]>) {
  return useQuery<ConversionJob[], ApiError>({
    queryKey: queryKeys.conversion.jobs(),
    queryFn: () => conversionApi.listJobs(),
    ...options
  });
}

export function useConversionJob(id?: string, options?: QueryOptions<ConversionJob>) {
  return useQuery<ConversionJob, ApiError>({
    queryKey: queryKeys.conversion.job(id ?? 'none'),
    queryFn: () => conversionApi.getJob(id ?? ''),
    enabled: Boolean(id),
    ...options
  });
}

export function useCreateConversionJob(
  options?: UseMutationOptions<ConversionJob, ApiError, ConversionJobRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<ConversionJob, ApiError, ConversionJobRequest>({
    ...options,
    mutationFn: (body) => conversionApi.createJob(body),
    onSuccess: async (job, variables, context, mutationContext) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversion.all });
      await options?.onSuccess?.(job, variables, context, mutationContext);
    }
  });
}

export function useCancelConversionJob(
  options?: UseMutationOptions<ConversionJob, ApiError, string>
) {
  const queryClient = useQueryClient();
  return useMutation<ConversionJob, ApiError, string>({
    ...options,
    mutationFn: (id) => conversionApi.cancelJob(id),
    onSuccess: async (job, variables, context, mutationContext) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversion.all });
      await options?.onSuccess?.(job, variables, context, mutationContext);
    }
  });
}
