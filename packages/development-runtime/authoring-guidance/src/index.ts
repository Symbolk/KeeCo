import { readFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { z } from 'zod';

/** Load packaged Skill bytes, including after recovery from a retained code
 * archive. Metadata and body share one source with the documentation reader. */
export function loadAuthoringSkill(url: URL, name: string) {
  const text = readFileSync(url, 'utf8');
  if (Buffer.byteLength(text) > 64 * 1024) throw new Error('authoring_skill_too_large');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) throw new Error('authoring_skill_frontmatter_required');
  const parsed = parseDocument(match[1]!, { uniqueKeys: true });
  if (parsed.errors.length || parsed.warnings.length)
    throw new Error('authoring_skill_metadata_invalid');
  const metadata = z
    .object({
      name: z.literal(name),
      description: z.string().min(1),
      metadata: z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) })
    })
    .parse(parsed.toJS({ maxAliasCount: 0 }));
  return { name: metadata.name, version: metadata.metadata.version, instruction: match[2]!.trim() };
}
export const authoringSkills = {
  requirements: loadAuthoringSkill(
    new URL('../skills/authoring-requirements/SKILL.md', import.meta.url),
    'authoring-requirements'
  ),
  resources: loadAuthoringSkill(
    new URL('../skills/authoring-resources/SKILL.md', import.meta.url),
    'authoring-resources'
  ),
  evaluation: loadAuthoringSkill(
    new URL('../skills/authoring-evaluation/SKILL.md', import.meta.url),
    'authoring-evaluation'
  ),
  delivery: loadAuthoringSkill(
    new URL('../skills/authoring-delivery/SKILL.md', import.meta.url),
    'authoring-delivery'
  )
} as const;
export type AuthoringSkill = keyof typeof authoringSkills;
export function authoringGuidance(...names: AuthoringSkill[]): string {
  return names
    .map((name) => {
      const skill = authoringSkills[name];
      return `[${skill.name}@${skill.version}]\n${skill.instruction}`;
    })
    .join('\n\n');
}
const items = z.array(z.string().trim().min(1).max(1000)).max(12);
export const authoringRequirementsSchema = z.strictObject({
  summary: z.string().trim().min(1).max(2000),
  constraints: items,
  openQuestions: items,
  declined: items,
  assumptions: items
});
export type AuthoringRequirements = z.infer<typeof authoringRequirementsSchema>;
