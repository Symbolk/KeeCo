import type { RepositoryReviewReference } from '@keeco/contracts';
export const repositoryReviewKey = (reference: RepositoryReviewReference) =>
  `repository-review:${reference.connectionId}:${reference.owner}/${reference.repo}:${reference.number}`;
