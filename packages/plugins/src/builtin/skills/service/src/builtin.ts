import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { canonicalSkillManifest, sha256Digest } from './manifest.js';
import { SkillError, type SkillRecord } from './types.js';
import type { SkillService } from './service.js';

/** Display metadata uses the same indexed tag fields as imported skill catalogs. */
export function instructionSkillDisplay(input: {
  name: readonly [string, string];
  description: readonly [string, string];
  tags: readonly (readonly [string, string])[];
}): AssetLocalization & { name: string; description: string } {
  return {
    name: input.name[0],
    description: input.description[0],
    i18n: {
      defaultLocale: 'zh-CN',
      translations: Object.fromEntries(
        ['zh-CN', 'en'].map((locale, index) => [
          locale,
          {
            name: input.name[index]!,
            description: input.description[index]!,
            ...Object.fromEntries(
              input.tags.map((tag, position) => [`tags.${position}`, tag[index]!])
            )
          }
        ])
      )
    }
  };
}

/**
 * Create an instruction-only skill under a stable system-owned key, or bring
 * the tenant's existing copy up to the shipped definition. Upgrades go through
 * the ordinary immutable revision owner (a new revision + a profile update),
 * so pinned sessions keep serving their sealed bytes and admissions verify the
 * same digests as manual edits. A copy the admin withdrew (revoked) or
 * archived keeps that decision — the conflict propagates instead of silently
 * resurrecting content.
 */
export async function upsertInstructionSkill(
  service: SkillService,
  input: AssetLocalization & {
    tenantId: string;
    actor: string;
    key: string;
    name: import('@keeco/contracts').AssetText;
    description: import('@keeco/contracts').AssetText;
    instruction: string;
  }
): Promise<SkillRecord> {
  try {
    return await service.createFromInstruction(input);
  } catch (error) {
    if (!(error instanceof SkillError) || error.code !== 'skill_key_conflict') throw error;
  }
  const canonical = canonicalSkillManifest({
    ...assetLocalization(input),
    instructionTemplate: input.instruction,
    inputSchemaDigest: sha256Digest('{}'),
    outputSchemaDigest: sha256Digest('{}'),
    operations: ['execute']
  });
  for (let attempt = 0; ; attempt += 1) {
    const skill = await service.getSkill(input.tenantId, { key: input.key });
    if (
      skill.createdBy !== input.actor ||
      skill.status !== 'active' ||
      skill.latestRevisionId === null ||
      skill.latestRevisionStatus !== 'ready' ||
      skill.latestRevisionRevoked
    )
      throw new SkillError('skill_key_conflict', 'This system skill key is not upgradeable.');
    if (JSON.stringify(assetLocalization(skill)) !== JSON.stringify(assetLocalization(input)))
      await service.updateProfile({
        tenantId: input.tenantId,
        skillId: skill.id,
        ...assetLocalization(input),
        name: assetLocalization(input).name ?? assetLocalization({ name: input.name }).name ?? '',
        description:
          assetLocalization(input).description ??
          assetLocalization({ description: input.description }).description ??
          ''
      });
    if (skill.latestRevisionDigest === canonical.digest)
      return service.getSkill(input.tenantId, { id: skill.id });
    try {
      await service.publishRevision({
        tenantId: input.tenantId,
        skillId: skill.id,
        manifest: canonical.manifest,
        sourceDigest: sha256Digest(input.instruction),
        actor: input.actor,
        expectedLatestRevisionId: skill.latestRevisionId
      });
    } catch (error) {
      // A concurrent upsert raced us to the same upgrade; re-check once and
      // let a genuine second conflict surface.
      if (!(error instanceof SkillError) || error.code !== 'skill_conflict' || attempt >= 1)
        throw error;
      continue;
    }
    return service.getSkill(input.tenantId, { id: skill.id });
  }
}
