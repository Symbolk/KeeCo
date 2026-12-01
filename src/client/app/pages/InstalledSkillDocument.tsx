import { useQuery } from '@tanstack/react-query';
import type { CatalogSkillPin } from '@keeco/contracts';
import { QueryState } from '@keeco/components/basic/QueryState';
import { apiGet } from '@keeco/shared/api/client';
import type { ApiError } from '@keeco/shared/api/errors';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { PluginDocumentation } from './PluginDocumentation';

export function InstalledSkillDocument({
  pin,
  acquisitionId,
  name
}: {
  pin: CatalogSkillPin;
  acquisitionId?: string | undefined;
  name: string;
}) {
  const { user } = useAuth();
  const { skillId, revisionId } = pin;
  const document = useQuery<string, ApiError>({
    queryKey: [
      'installed-skill-document',
      user?.kind,
      authSubjectId(user),
      user?.tenantId,
      skillId,
      revisionId,
      acquisitionId
    ],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { content } = await apiGet<{ content: string }>('/api/v1/skill/installed/document', {
        signal,
        query: { skillId, revisionId, acquisitionId }
      });
      return content;
    }
  });

  return (
    <QueryState
      data={document.data}
      error={document.error}
      isLoading={document.isLoading}
      isEmpty={(text) => !text.trim()}
      emptyDescription={copy('该版本未提供使用说明')}
      errorMessage={copy('无法读取技能内容')}
      onRetry={document.refetch}
    >
      {(markdown) => (
        <PluginDocumentation
          files={[]}
          markdown={markdown}
          documentTitle={name}
          resourceKind="skill"
          initialPath="SKILL.md"
          presentation="reading"
        />
      )}
    </QueryState>
  );
}
