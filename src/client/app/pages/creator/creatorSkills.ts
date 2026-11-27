import { apiCommand, apiGet } from '@keeco/shared/api/client';
import type { SkillManifestView } from '@keeco/shared/api/types/agents';

export interface OwnSkillInput {
  name: string;
  description: string;
  /** The skill's entry text: what SKILL.md says after its frontmatter. */
  instruction: string;
}

export interface OwnSkillRevision {
  id: string;
  skillId: string;
  revisionNumber: number;
  manifest?: Pick<SkillManifestView, 'instructionTemplate' | 'entry' | 'assets'> | null;
}

/** What a creator sends for a skill of their own. The server checks the maker, not a management permission. */
export const createOwnSkill = (input: OwnSkillInput) =>
  apiCommand<{ id: string; latestRevisionId: string | null; latestRevisionNumber: number }>(
    '/api/v1/skill/personal',
    input
  );

export const reviseOwnSkill = (
  input: OwnSkillInput & { skillId: string; expectedLatestRevisionId: string | null }
) => apiCommand<OwnSkillRevision>('/api/v1/skill/personal/revisions', input);

export const readOwnSkillRevision = (revisionId: string, signal?: AbortSignal) =>
  apiGet<OwnSkillRevision>('/api/self/v1/skill/revisions/detail', {
    query: { id: revisionId },
    signal
  });

export const readOwnSkillAsset = (revisionId: string, digest: string) =>
  apiGet<{ content: string }>('/api/self/v1/skill/assets/detail', {
    query: { revisionId, digest, format: 'content' }
  }).then(({ content }) => content);
