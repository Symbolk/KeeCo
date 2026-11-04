import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../shared/auth';
import { loadSessionSkillCatalog } from './sessionSkillCatalog';

export function useSessionSkills(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['session-store-skills', user?.id, user?.tenantId, { maxSkills: 8 }],
    queryFn: ({ signal }) => loadSessionSkillCatalog(signal),
    enabled,
    retry: false
  });
}
