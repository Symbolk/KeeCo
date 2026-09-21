import { useQuery } from '@tanstack/react-query';
import { getRuntimeModes } from '../api/runtimeModes';
import { getActiveTenantScope } from '../api/tenantScope';

export function useRuntimeModes(enabled: boolean) {
  return useQuery({
    queryKey: ['tenant', 'runtimeModes', getActiveTenantScope()],
    queryFn: ({ signal }) => getRuntimeModes(signal),
    enabled,
    staleTime: 30_000
  });
}
