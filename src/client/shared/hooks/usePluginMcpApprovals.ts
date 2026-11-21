import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
type Approval = {
  installationId: string;
  componentId: string;
  packageDigest: string;
  status: string;
  revision: number;
};

export function usePluginMcpApprovals(digest: string, installationIds: string[], own = false) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [
      'standard-plugin-mcp-access',
      authSubjectId(user),
      user?.tenantId,
      digest,
      installationIds,
      own
    ],
    queryFn: async ({ signal }) => {
      const results = await Promise.all(
        installationIds.map((installationId) =>
          apiGet<{ data: Approval[] }>('/api/v1/mcp/approvals', {
            signal,
            query: { installationId, ...(own ? { scope: 'own' } : {}) }
          })
        )
      );
      return results.flatMap((result) => result.data);
    },
    enabled: installationIds.length > 0,
    retry: false
  });
}
