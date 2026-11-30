import {
  assetLocalization,
  documentAssetLocalization,
  type InstalledSkillEntry
} from '@keeco/contracts';
import { linkeeMemOffer } from '@keeco/plugins/memory/host/offer';
import { SkillError, upsertInstructionSkill, type SkillService } from '@keeco/plugins/skills';
import { readyMemoryLibraries } from './memory-library-content.js';
import type { StandardMcpSession } from './standard-mcp-session.js';
import { standardPluginCatalogEntry } from './standard-plugin-catalog-entry.js';

const supply = linkeeMemOffer.agentPlugin;
const pkg = standardPluginCatalogEntry(supply, [], supply);
const guide = pkg.contents?.skills.find((skill) => skill.linkComponent === 'skill:linkeemem');

export async function installedMemoryGuide(
  session: StandardMcpSession | null | undefined,
  actor: { tenantId: string; userId: string },
  source: 'http-session' | 'trusted-local',
  service: SkillService
): Promise<InstalledSkillEntry | null> {
  if (!session) return null;
  const libraries = await readyMemoryLibraries(
    session,
    { tenantId: actor.tenantId, subjectKind: 'user', subjectId: actor.userId },
    source
  );
  if (!libraries.length) return null;
  if (!guide?.instruction) throw new Error('LinkeeMem guide is missing from the shipped package');

  const text = assetLocalization({
    name: { zh: guide.name['zh-CN'], en: guide.name.en },
    description: { zh: guide.summary['zh-CN'], en: guide.summary.en }
  });
  const skill = await upsertInstructionSkill(service, {
    ...text,
    tenantId: actor.tenantId,
    actor: 'system:memory-skills',
    key: 'builtin.memory.linkeemem',
    instruction: guide.instruction
  }).catch((error: unknown) => {
    if (error instanceof SkillError && error.code === 'skill_key_conflict') return null;
    throw error;
  });
  if (
    !skill?.latestRevisionId ||
    skill.latestRevisionStatus !== 'ready' ||
    skill.latestRevisionRevoked
  )
    return null;

  return {
    ...text,
    ...(pkg.icon ? { icon: pkg.icon } : {}),
    origin: 'builtin',
    state: 'active',
    skillId: skill.id,
    invocation: { model: true, user: false },
    invocationName: supply.packageKey,
    source: {
      kind: 'builtin',
      packageKey: supply.packageKey,
      memberKey: guide.linkComponent,
      slug: supply.packageKey,
      publisher: documentAssetLocalization(supply.originalManifest)
    },
    versions: [
      {
        label: supply.originalVersion ?? String(skill.latestRevisionNumber),
        selections: [{ skillId: skill.id, revisionId: skill.latestRevisionId }]
      }
    ]
  };
}
