import { repositoryReviewKey } from '@keeco/plugins/builtin/projects/client/workspace/repositoryReviewKey';
import { repositoryReviewReferenceSchema, type RepositoryReviewReference } from '@keeco/contracts';
import type { SessionTab } from './useWorkspaceTabs';

export function repositoryReviewTab(reference: RepositoryReviewReference): SessionTab {
  return {
    key: repositoryReviewKey(reference),
    kind: 'repository-review',
    title: `${reference.repo} #${reference.number}`,
    reference
  };
}
export function repositoryReviewFromSearch(search: string): RepositoryReviewReference | null {
  try {
    const raw = new URLSearchParams(search).get('review');
    if (!raw || raw.length > 2048) return null;
    const parsed = repositoryReviewReferenceSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
