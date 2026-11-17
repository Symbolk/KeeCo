import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { localizedAssetField } from '@keeco/contracts';
import { Button, ContentState } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { FrameworkSkillDisclosure } from './FrameworkSkills';

type Skill = {
  id: string;
  key?: string;
  name: string;
  description?: string;
  status: string;
  latestRevisionId?: string;
  latestRevisionStatus?: string;
  latestRevisionNumber: number;
  latestRevisionRevoked: boolean;
  origin: string;
  createdByCurrentUser: boolean;
};

type SkillLink = {
  key: string;
  name: string;
  framework: string;
  destination: string;
  skillId?: string;
};
const root = '/api/v1/standard-plugins/frameworks/links';
export function useSkillRegistry(
  enabled: boolean,
  identity: string,
  owner: string | undefined,
  search: string
) {
  const language = useInterfaceLanguage();
  const created = useQuery({
    queryKey: ['authored-skill-registry', identity],
    queryFn: async ({ signal }) => {
      const { data } = await apiGet<{ data: Skill[] }>('/api/self/v1/skill', { signal });
      return data.filter(
        (s) =>
          s.createdByCurrentUser &&
          (s.origin === 'authored' || s.key?.startsWith('creator.')) &&
          s.status === 'active' &&
          s.latestRevisionId &&
          s.latestRevisionStatus === 'ready' &&
          !s.latestRevisionRevoked
      );
    },
    enabled,
    retry: false
  });
  const links = useQuery({
    queryKey: ['registered-skill-links', owner],
    queryFn: ({ signal }) => apiGet<SkillLink[]>(root, { signal }),
    enabled: enabled && !!owner,
    retry: false
  });
  const term = search.trim().toLocaleLowerCase();
  const createdRows =
    created.data
      ?.map((s) => ({
        skill: s,
        name: localizedAssetField(s, 'name', language),
        description: localizedAssetField(s, 'description', language)
      }))
      .filter(({ name, description }) =>
        (name + ' ' + description).toLocaleLowerCase().includes(term)
      ) ?? [];
  const linkedRows =
    links.data
      ?.map((link) => {
        const source = link.skillId && created.data?.find((skill) => skill.id === link.skillId);
        return source ? { ...link, name: localizedAssetField(source, 'name', language) } : link;
      })
      .filter((row) =>
        [row.name, row.framework, row.destination].some((value) =>
          value.toLocaleLowerCase().includes(term)
        )
      ) ?? [];
  return { created, links, createdRows, linkedRows };
}
type Registry = ReturnType<typeof useSkillRegistry>;

export function CreatedSkills({
  registry,
  frameworkOwner
}: {
  registry: Registry;
  frameworkOwner: string | undefined;
}) {
  const { created: query, createdRows: rows } = registry;
  if (query.isError)
    return (
      <ContentState
        tone="error"
        title={copy('无法读取 KeeCo 创建的技能')}
        actions={<Button onClick={() => void query.refetch()}>{copy('重试')}</Button>}
      />
    );
  if (!rows.length) return null;
  return (
    <section className="application-catalog-group">
      <h2>{copy('KeeCo 创建的技能')}</h2>
      <ul className="application-list">
        {rows.map(({ skill, name, description }) => (
          <li key={skill.id} className="application-row">
            <div className="application-row-copy">
              <strong>{name}</strong>
              {description && <span className="plugin-card-summary">{description}</span>}
              <span>
                {copy('版本')} {skill.latestRevisionNumber}
              </span>
              {frameworkOwner && (
                <FrameworkSkillDisclosure
                  key={skill.latestRevisionId}
                  owner={frameworkOwner}
                  initiallyOpen={false}
                  detail={{ skillId: skill.id, revisionId: skill.latestRevisionId! }}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RegisteredSkillLinks({ registry, owner }: { registry: Registry; owner: string }) {
  const client = useQueryClient();
  const { links, linkedRows: rows } = registry;
  const remove = useMutation({
    mutationFn: (key: string) => apiCommand(root + '/remove', { key }),
    onSettled: async () => {
      await Promise.all([
        links.refetch(),
        client.invalidateQueries({ queryKey: ['framework-link', owner] })
      ]);
    }
  });
  if (links.isError)
    return (
      <ContentState
        title={copy('无法读取技能链接')}
        tone="error"
        actions={<Button onClick={() => void links.refetch()}>{copy('重试')}</Button>}
      />
    );
  if (!rows.length && !remove.isError) return null;
  return (
    <section className="application-catalog-group">
      <h2>{copy('已链接到外部智能体')}</h2>
      <ul className="application-list">
        {rows.map((row) => (
          <li key={row.key} className="application-row">
            <div className="application-row-copy">
              <strong>
                {row.name} · {row.framework}
              </strong>
              <code className="capability-member-slug">{row.destination}</code>
            </div>
            <Button
              disabled={remove.isPending}
              loading={remove.isPending && remove.variables === row.key}
              onClick={() => remove.mutate(row.key)}
            >
              {copy('移除链接')}
            </Button>
          </li>
        ))}
      </ul>
      {remove.isError && <p role="alert">{remove.error.message}</p>}
    </section>
  );
}
