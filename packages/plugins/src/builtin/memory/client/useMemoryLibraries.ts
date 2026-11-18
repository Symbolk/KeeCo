import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { linKeeMemConnection, type MemoryLibraryRegistration } from '../public';

export function useMemoryLibraries(enabled = true) {
  const { user } = useAuth();
  const owner = authSubjectId(user);
  const queryKey = ['custom-mcp-connectors', linKeeMemConnection.serverName, user?.tenantId, owner];
  const libraries = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      apiGet<{ connections: MemoryLibraryRegistration[] }>(
        '/api/v1/standard-plugins/mcp-registrations',
        { signal, query: { integration: linKeeMemConnection.serverName } }
      ),
    enabled: enabled && !!owner,
    staleTime: 0,
    refetchInterval: (q) =>
      q.state.status !== 'error' &&
      q.state.data?.connections?.some((row) => ['activating', 'releasing'].includes(row.status))
        ? 2000
        : false,
    refetchOnWindowFocus: 'always',
    retry: false
  });
  return { libraries, queryKey };
}
