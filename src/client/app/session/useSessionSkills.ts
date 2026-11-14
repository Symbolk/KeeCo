import { useQuery } from '@tanstack/react-query';
import { authSubjectId } from '../../shared/auth/subject';
import { useAuth } from '../../shared/auth';
import { loadSessionSkillCatalog } from './sessionSkillCatalog';

export function useSessionSkills(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['session-skills', authSubjectId(user), user?.tenantId, { maxSkills: 8 }],
    queryFn: ({ signal }) => loadSessionSkillCatalog(signal),
    enabled,
    retry: false
  });
}
