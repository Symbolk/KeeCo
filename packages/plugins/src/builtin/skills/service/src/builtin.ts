import { canonicalSkillManifest, sha256Digest } from './manifest.js';
import { SkillError, type SkillRecord } from './types.js';
import type { SkillService } from './service.js';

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
  input: {
    tenantId: string;
    actor: string;
    key: string;
    name: string;
    description: string;
    instruction: string;
  }
): Promise<SkillRecord> {
  try {
    return await service.createFromInstruction(input);
  } catch (error) {
    if (!(error instanceof SkillError) || error.code !== 'skill_key_conflict') throw error;
  }
  const canonical = canonicalSkillManifest({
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
    if (skill.name !== input.name || skill.description !== input.description)
      await service.updateProfile({
        tenantId: input.tenantId,
        skillId: skill.id,
        name: input.name,
        description: input.description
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
