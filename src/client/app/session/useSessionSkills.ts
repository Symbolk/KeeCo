import { useQuery } from '@tanstack/react-query';
import { authSubjectId } from '../../shared/auth/subject';
import { useAuth } from '../../shared/auth';
import { loadSessionSkillCatalog, loadInstalledSessionAgents } from './sessionSkillCatalog';

export function useSessionSkills(enabled: boolean) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['session-skills', authSubjectId(user), user?.tenantId, { maxSkills: 8 }],
    queryFn: ({ signal }) => loadSessionSkillCatalog(signal),
    enabled,
    retry: false
  });
  return { ...query, data: query.data?.skills, unavailable: query.data?.unavailable };
}

export function useInstalledSessionAgents(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['session-installed-agents', authSubjectId(user), user?.tenantId],
    queryFn: ({ signal }) => loadInstalledSessionAgents(signal),
    enabled,
    retry: false
  });
}
