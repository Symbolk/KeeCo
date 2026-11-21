import { documentAssetLocalization } from '@keeco/contracts';
import { parseDocument } from 'yaml';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { isObject } from './types.js';
import type { StandardSkill } from './types.js';

/**
 * The standard skill `name` grammar: lowercase unicode letters, digits and
 * intra-word hyphens, at most 64 characters. Exported so REMOTE package
 * adapters (the community hub's dotted slug directories) adapt to the
 * standard name against the same pattern the parser enforces — never a
 * drifting copy of the regex.
 */
export const STANDARD_SKILL_NAME_PATTERN = /^[\p{Ll}\p{Lo}\p{Nd}]+(?:-[\p{Ll}\p{Lo}\p{Nd}]+)*$/u;

/** Explicit Agent Skills parser; unrelated to permissive legacy market formats. */
export function parseAgentSkill(
  bytes: Uint8Array,
  directoryName?: string,
  path?: string
): StandardSkill {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('SKILL.md must be UTF-8');
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) throw new Error('SKILL.md requires YAML frontmatter');
  const doc = parseDocument(match[1]!, { uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid SKILL.md YAML');
  let metadata: unknown;
  try {
    metadata = doc.toJS({ maxAliasCount: 32 });
  } catch {
    throw new Error('Invalid SKILL.md YAML aliases');
  }
  if (!isObject(metadata)) throw new Error('Skill frontmatter must be a mapping');
  const name = metadata['name'];
  if (
    typeof name !== 'string' ||
    [...name].length > 64 ||
    !STANDARD_SKILL_NAME_PATTERN.test(name) ||
    (directoryName !== undefined && name !== directoryName)
  ) {
    throw new Error('Skill name must match its directory and naming constraints');
  }
  const description = metadata['description'];
  if (
    typeof description !== 'string' ||
    description.trim().length === 0 ||
    [...description].length > 1024
  )
    throw new Error('Invalid skill description');
  for (const key of ['license', 'compatibility', 'allowed-tools']) {
    if (key in metadata && typeof metadata[key] !== 'string')
      throw new Error(`Invalid skill ${key}`);
  }
  const compatibility = metadata['compatibility'];
  if (
    typeof compatibility === 'string' &&
    (compatibility.length === 0 || [...compatibility].length > 500)
  )
    throw new Error('Invalid skill compatibility');
  if (
    'metadata' in metadata &&
    (!isObject(metadata['metadata']) ||
      Object.values(metadata['metadata']).some((v) => typeof v !== 'string'))
  )
    throw new Error('Skill metadata must map strings to strings');
  return {
    kind: 'agent-skill',
    name,
    path: path ?? `${name}/SKILL.md`,
    metadata,
    body: match[2]!,
    digest: `sha256:${sha256BytesHex(bytes)}`,
    allowedTools: typeof metadata['allowed-tools'] === 'string' ? metadata['allowed-tools'] : null
  };
}

/** Read optional KeeCo display metadata without changing external skill identity or instruction bytes. */
function skillFrontmatter(text: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return {};
  const doc = parseDocument(match[1]!, { uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid SKILL.md YAML');
  const metadata: unknown = doc.toJS({ maxAliasCount: 32 });
  if (!isObject(metadata)) throw new Error('Skill frontmatter must be a mapping');
  return metadata;
}

export function readSkillLocalization(text: string) {
  return documentAssetLocalization(skillFrontmatter(text));
}

/** Older inline instructions have no frontmatter and are invocable through both entries. */
export function skillInvocationMetadata(text: string) {
  const data = skillFrontmatter(text);
  for (const key of ['disable-model-invocation', 'user-invocable'])
    if (key in data && typeof data[key] !== 'boolean')
      throw new Error('Invalid skill invocation control');
  return {
    ...(typeof data.name === 'string' ? { invocationName: data.name } : {}),
    invocation: {
      model: data['disable-model-invocation'] !== true,
      user: data['user-invocable'] !== false
    }
  };
}
