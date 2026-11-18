import { skillInvocationMetadata } from '@keeco/imports';
import type { InstalledSkillEntry } from '@keeco/contracts';
import type { SkillService, InstalledSkillProvider } from '@keeco/plugins/builtin/skills';

/** Only immutable frontmatter is cached. Installation visibility is resolved for every request. */
export function installedSessionSkillProvider(
  installed: InstalledSkillProvider,
  service: () => SkillService | null
): InstalledSkillProvider {
  const metadata = new Map<string, ReturnType<typeof skillInvocationMetadata>>();
  return async (actor) => {
    const catalog = await installed(actor);
    const owner = service();
    if (!owner) throw new Error('skill_authority_unavailable');
    const data: InstalledSkillEntry[] = [];
    for (const entry of catalog.data) {
      const controls = [];
      for (const pin of entry.versions[0]?.selections ?? []) {
        const key = JSON.stringify([actor.tenantId, pin.revisionId]);
        let value = metadata.get(key);
        if (!value) {
          try {
            const document = await owner.readInstruction(actor.tenantId, pin.revisionId);
            value = skillInvocationMetadata(document.text);
            if (metadata.size >= 2048) metadata.delete(metadata.keys().next().value!);
            metadata.set(key, value);
          } catch {
            // Keep the installation discoverable while its instruction cannot be verified.
            value = { invocation: { model: false, user: false } };
          }
        }
        controls.push(value);
      }
      data.push({
        ...entry,
        ...(controls.length === 1 && controls[0]?.invocationName
          ? { invocationName: controls[0].invocationName }
          : {}),
        invocation: {
          model: controls.length > 0 && controls.every((c) => c.invocation.model),
          user: controls.length > 0 && controls.every((c) => c.invocation.user)
        }
      });
    }
    return { ...catalog, data };
  };
}
