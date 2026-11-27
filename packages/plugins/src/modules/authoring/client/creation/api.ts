import { useQuery } from '@tanstack/react-query';
import type { KeeCoCreationCandidate } from '@keeco/contracts';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { apiGet } from '@keeco/shared/api/client';

export const creationEndpoint = '/api/v1/keeco-creation';

export function useCreationCandidate(sessionId: string | undefined, enabled: boolean) {
  const { user } = useAuth();
  const scope = ['keeco-creation', authSubjectId(user), user?.tenantId];
  const queryKey = [...scope, sessionId, 'candidate'];
  const sessionPath = `${creationEndpoint}/sessions/${encodeURIComponent(sessionId ?? '')}`;
  const saved = useQuery({
    queryKey,
    enabled: !!sessionId && enabled,
    queryFn: ({ signal }) =>
      apiGet<{ candidate: KeeCoCreationCandidate | null }>(sessionPath + '/candidate', { signal }),
    retry: false
  });
  return { scope, queryKey, sessionPath, saved };
}
