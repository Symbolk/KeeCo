import { appStoreSessionSelectionSchema, type AppStoreSessionSelection } from '@keeco/contracts';
import { interfaceCopy as copy } from '../../shared/interfaceCopy';
import type { StandardPackageSkillView } from '../../shared/api/types';
import { apiGet } from '../../shared/api/client';
import type { SessionSkillSelection } from './sessionDraft';
import { pluginResourcesApi } from '../../shared/api/pluginResources';

export type InstalledSessionSkill = {
  id: string;
  name: string;
  description: string;
  storeInstallationId?: string;
  latestRevisionId: string;
  status: 'active';
  latestRevisionStatus: 'ready';
  latestRevisionRevoked: false;
  enterpriseProvided: boolean;
  /** Complete installation-bound composition; single-skill entries use their original fields. */
  selections?: SessionSkillSelection[];
};

/** The plugin resource host resolves the publication and installation; item IDs are not skill IDs. */
export async function resolveSessionSkillSelections(
  installationId: string
): Promise<AppStoreSessionSelection['skills']> {
  const result = appStoreSessionSelectionSchema.parse(
    await pluginResourcesApi.sessionSelection(installationId, { maxSkills: 8 })
  );
  if (result.skills.some((selection) => selection.storeInstallationId !== installationId))
    throw new Error(copy('技能安装已变化，请刷新后重试。'));
  return result.skills;
}

export function installedSkillSelections(skill: InstalledSessionSkill): SessionSkillSelection[] {
  return (
    skill.selections ?? [
      {
        skillId: skill.id,
        revisionId: skill.latestRevisionId,
        ...(skill.storeInstallationId ? { storeInstallationId: skill.storeInstallationId } : {})
      }
    ]
  );
}

async function resourceSkillCatalog(signal?: AbortSignal): Promise<InstalledSessionSkill[]> {
  const installations = await pluginResourcesApi.installations(signal, 'skill');
  const entries = await Promise.all(
    installations
      .filter(
        (installation) =>
          installation.desiredState === 'enabled' &&
          installation.realizationState === 'ready' &&
          installation.admissionOpen
      )
      .map(async (installation) => {
        const state = await pluginResourcesApi.installation(installation.id, signal, {
          maxSkills: 8
        });
        if (!state.actions?.useInSessionAvailable) return null;
        const [selections, detail] = await Promise.all([
          resolveSessionSkillSelections(installation.id),
          state.resource ?? pluginResourcesApi.detail(installation.itemId, signal)
        ]);
        if (detail.item.id !== installation.itemId || detail.item.kind !== 'skill')
          throw new Error(copy('技能安装已变化，请刷新后重试。'));
        const selection = selections[0]!;
        return {
          ...(selections.length > 1 || selections.some((pin) => pin.storeInstallationRevisionId)
            ? { selections }
            : {}),
          id: selection.skillId,
          name: detail.item.name,
          description: detail.item.summary,
          storeInstallationId: selection.storeInstallationId,
          latestRevisionId: selection.revisionId,
          status: 'active' as const,
          latestRevisionStatus: 'ready' as const,
          latestRevisionRevoked: false as const,
          enterpriseProvided: installation.owner.kind === 'enterprise'
        };
      })
  );
  return entries.filter((entry) => entry !== null);
}

async function standardSkillCatalog(signal?: AbortSignal): Promise<InstalledSessionSkill[]> {
  const { data } = await apiGet<{ data: StandardPackageSkillView[] }>(
    '/api/v1/skill/standard-packages',
    { signal }
  );
  return data.flatMap((row) =>
    row.availability === 'published' && row.skillId && row.revisionId && row.publicationDigest
      ? [
          {
            id: row.skillId,
            name: row.name,
            description: row.description,
            latestRevisionId: row.revisionId,
            status: 'active',
            latestRevisionStatus: 'ready',
            latestRevisionRevoked: false,
            enterpriseProvided: false
          }
        ]
      : []
  );
}

export async function loadSessionSkillCatalog(signal?: AbortSignal) {
  const [standard, published] = await Promise.allSettled([
    standardSkillCatalog(signal),
    resourceSkillCatalog(signal)
  ]);
  signal?.throwIfAborted();
  if (standard.status === 'rejected' && published.status === 'rejected') throw standard.reason;
  return {
    skills: [
      ...(standard.status === 'fulfilled' ? standard.value : []),
      ...(published.status === 'fulfilled' ? published.value : [])
    ],
    unavailable:
      standard.status === 'rejected'
        ? ('standard' as const)
        : published.status === 'rejected'
          ? ('published' as const)
          : null
  };
}

export async function resolveSkillChoice(
  choice: InstalledSessionSkill
): Promise<SessionSkillSelection[]> {
  if (choice.storeInstallationId) return resolveSessionSkillSelections(choice.storeInstallationId);
  const published = (await standardSkillCatalog()).find(
    (row) => row.id === choice.id && row.latestRevisionId === choice.latestRevisionId
  );
  if (!published) throw Error(copy('技能安装已变化，请刷新后重试。'));
  return installedSkillSelections(published);
}

/** The same Agent definition can be installed several times, including at different release pins. */
export async function loadInstalledSessionAgents(signal: AbortSignal) {
  const installations = (await pluginResourcesApi.installations(signal, 'agent')).filter(
    (row) => row.desiredState === 'enabled' && row.realizationState === 'ready' && row.admissionOpen
  );
  const agents = await Promise.all(
    installations.map(async (row) => {
      const capacity = { allowAgent: true };
      const state = await pluginResourcesApi.installation(row.id, signal, capacity);
      if (!state.actions?.useInSessionAvailable) return null;
      const selection = await pluginResourcesApi.sessionSelection(row.id, capacity);
      if (!selection.agentId || selection.agentInstallationId !== row.id)
        throw Error(copy('智能体安装已变化，请刷新后重试。'));
      const detail = state.resource ?? (await pluginResourcesApi.detail(row.itemId, signal));
      if (detail.item.id !== row.itemId || detail.item.kind !== 'agent')
        throw Error(copy('智能体安装已变化，请刷新后重试。'));
      return {
        id: selection.agentId,
        installationId: row.id,
        ...(selection.agentInstallationRevisionId
          ? { installationRevisionId: selection.agentInstallationRevisionId }
          : {}),
        name: detail.item.name,
        description: detail.item.summary,
        badge: detail.version.label,
        enterpriseProvided: row.owner.kind === 'enterprise'
      };
    })
  );
  signal.throwIfAborted();
  return agents.filter((agent) => agent !== null);
}
