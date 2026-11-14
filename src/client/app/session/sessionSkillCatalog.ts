import { appStoreSessionSelectionSchema, type AppStoreSessionSelection } from '@keeco/contracts';
import type { StandardPackageSkillView } from '../../shared/api/types';
import { apiGet } from '../../shared/api/client';
import type { SessionSkillSelection } from './sessionDraft';
import { appStoreApi } from '../../shared/api/appStore';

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
  /** Complete store-issued composition; single-skill entries use their original fields. */
  selections?: SessionSkillSelection[];
};

/** The store resolves the publication and installation; item IDs are not skill IDs. */
export async function resolveSessionSkillSelections(
  installationId: string
): Promise<AppStoreSessionSelection['skills']> {
  const result = appStoreSessionSelectionSchema.parse(
    await appStoreApi.sessionSelection(installationId, { maxSkills: 8 })
  );
  if (result.skills.some((selection) => selection.storeInstallationId !== installationId))
    throw new Error('技能安装已变化，请刷新后重试。');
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

async function storeSkillCatalog(signal?: AbortSignal): Promise<InstalledSessionSkill[]> {
  const installations = await appStoreApi.installations(signal);
  const entries = await Promise.all(
    installations
      .filter(
        (installation) =>
          installation.desiredState === 'enabled' &&
          installation.realizationState === 'ready' &&
          installation.admissionOpen
      )
      .map(async (installation) => {
        const state = await appStoreApi.installation(installation.id, signal, { maxSkills: 8 });
        if (!state.actions?.useInSessionAvailable) return null;
        const [selections, detail] = await Promise.all([
          resolveSessionSkillSelections(installation.id),
          appStoreApi.detail(installation.itemId, signal)
        ]);
        if (detail.item.id !== installation.itemId || detail.item.kind !== 'skill')
          throw new Error('技能安装已变化，请刷新后重试。');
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

export async function loadSessionSkillCatalog(
  signal?: AbortSignal
): Promise<InstalledSessionSkill[]> {
  const [standard, store] = await Promise.all([
    standardSkillCatalog(signal),
    storeSkillCatalog(signal)
  ]);
  return [...standard, ...store];
}

export async function resolveSkillChoice(
  choice: InstalledSessionSkill
): Promise<SessionSkillSelection[]> {
  if (choice.storeInstallationId) return resolveSessionSkillSelections(choice.storeInstallationId);
  const published = (await standardSkillCatalog()).find(
    (row) => row.id === choice.id && row.latestRevisionId === choice.latestRevisionId
  );
  if (!published) throw Error('技能安装已变化，请刷新后重试。');
  return installedSkillSelections(published);
}
