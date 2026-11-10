import type { TenantSkillView } from '@keeco/shared/api';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import type { AgentPluginView } from '../../shared/api/agentLifecycle';
import type { PluginDisplayDocument } from '../../shared/pluginPresentation/display';

export interface AgentResourceRow {
  name: string;
  description: string;
  source?: string;
  status?: string;
  skillId?: string;
  plugin?: { packageKey: string; sourceNamespace: string };
}

export function resolveAgentSkill(
  id: string,
  skills: TenantSkillView[]
): AgentResourceRow | undefined {
  // Creator specifications use skill-<entity ID> as a dependency alias (not an entity ID).
  // Compare against server-owned identities; never synthesize a detail-page entity ID.
  const matches = skills.filter(
    (skill) => skill.id === id || skill.key === id || `skill-${skill.id}` === id
  );
  if (matches.length !== 1) return undefined;
  const skill = matches[0];
  return {
    name: skill.name,
    description: skill.description.split(/\n\s*来源:/)[0],
    source: skill.catalogSource === 'platform' ? '平台技能' : '工作空间技能',
    status:
      skill.status === 'archived'
        ? '已归档'
        : skill.latestRevisionRevoked
          ? '已撤销'
          : skill.latestRevisionStatus === 'needs_resolution'
            ? '待完善'
            : undefined,
    skillId: skill.id
  };
}

export function resolveAgentPlugin(
  id: string,
  installed: AgentPluginView[],
  documents: PluginDisplayDocument[],
  complete = true
): AgentResourceRow | undefined {
  const installedMatches = installed.filter((plugin) =>
    [
      plugin.installationHandle,
      plugin.pluginKey,
      plugin.packageKey,
      plugin.cordisIdentity
    ].includes(id)
  );
  const runtime = installedMatches.length === 1 ? installedMatches[0] : undefined;
  const matches = documents.filter(({ product }) =>
    [id, runtime?.packageKey].includes(product.packageKey)
  );
  const unique = [
    ...new Map(
      matches.map((doc) => [`${doc.product.sourceNamespace}\0${doc.product.packageKey}`, doc])
    ).values()
  ];
  const document = complete && unique.length === 1 ? unique[0] : undefined;
  if (!document && !runtime) return undefined;
  return {
    name: (document ? assetDisplayView(document.product).name : undefined) || runtime!.displayName,
    description:
      (document ? assetDisplayView(document.product).summary : undefined) ||
      assetDisplayView(runtime!).description,
    source: document?.product.publisher,
    status: !document ? '目录详情未匹配' : undefined,
    plugin: document
      ? {
          packageKey: document.product.packageKey,
          sourceNamespace: document.product.sourceNamespace
        }
      : undefined
  };
}
