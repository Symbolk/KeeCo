import { z } from 'zod';
import { projectIdSchema } from './projects.js';

export const repositoryProviderSchema = z.enum(['github', 'gitee']);
export type RepositoryProvider = z.infer<typeof repositoryProviderSchema>;
export const repositorySegmentSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N}_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
export const repositoryPageSchema = z.strictObject({
  page: z.number().int().min(1).max(10000).default(1),
  perPage: z.number().int().min(1).max(100).default(30)
});
export const repositoryRefSchema = z.strictObject({
  owner: repositorySegmentSchema,
  repo: repositorySegmentSchema
});
export const repositoryBranchesQuerySchema = repositoryRefSchema.extend(repositoryPageSchema.shape);
export const repositoryConnectionSchema = z.strictObject({
  provider: repositoryProviderSchema,
  connectionId: projectIdSchema
});
/** Provider IDs remain external identifiers, never KeeCo entity IDs. */
export interface RemoteRepositoryView {
  provider: RepositoryProvider;
  externalId: string;
  owner: string;
  name: string;
  fullName: string;
  description: string;
  private: boolean;
  archived: boolean;
  defaultBranch: string | null;
  webUrl: string;
  cloneUrl: string;
  updatedAt: string | null;
}
export interface RemoteRepositoryPage {
  repositories: RemoteRepositoryView[];
  page: number;
  hasMore: boolean;
}
export interface RemoteBranchPage {
  branches: { name: string; commit: string; protected: boolean }[];
  page: number;
  hasMore: boolean;
}

export const repositoryPullListSchema = repositoryBranchesQuerySchema.extend({
  state: z.enum(['open', 'closed', 'all']).default('open')
});
export const repositoryPullRefSchema = repositoryRefSchema.extend({
  number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
});
const repositoryCommitSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const repositoryPullFilesSchema = repositoryPullRefSchema.extend({
  ...repositoryPageSchema.shape,
  head: repositoryCommitSchema,
  base: repositoryCommitSchema
});
export const repositoryReviewReferenceSchema = repositoryConnectionSchema.extend(
  repositoryPullRefSchema.shape
);
export type RepositoryReviewReference = z.infer<typeof repositoryReviewReferenceSchema>;
export interface RepositoryPullView {
  number: number;
  title: string;
  body: string;
  bodyTruncated: boolean;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  author: string;
  webUrl: string;
  updatedAt: string | null;
  head: { ref: string; sha: string | null };
  base: { ref: string; sha: string | null };
}
export interface RepositoryPullPage {
  pulls: RepositoryPullView[];
  page: number;
  hasMore: boolean;
}
export interface RepositoryPullFile {
  path: string;
  previousPath: string | null;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed';
  additions: number | null;
  deletions: number | null;
  patch: string | null;
  patchIncomplete: boolean;
}
export interface RepositoryPullFiles {
  files: RepositoryPullFile[];
  page: number;
  hasMore: boolean;
  incomplete: boolean;
  head: string;
  base: string;
}

export const repositoryCloneDirectorySchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u)
  .refine(
    (value) => !/[. ]$/.test(value) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)
  );
export const repositoryCloneRequestSchema = repositoryRefSchema.extend({
  directoryName: repositoryCloneDirectorySchema,
  selectionToken: z.string().min(32).max(128),
  commandKey: z.string().min(8).max(160)
});
export type RepositoryCloneRequest = z.infer<typeof repositoryCloneRequestSchema>;
export interface RepositoryCloneView {
  id: string;
  provider: RepositoryProvider;
  connectionId: string;
  repository: string;
  destination: string;
  status: 'queued' | 'running' | 'canceling' | 'completed' | 'failed' | 'canceled' | 'interrupted';
  phase: 'preparing' | 'receiving' | 'resolving' | 'checkout' | 'binding' | 'finished';
  phasePercent: number | null;
  projectId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const repositoryBranchNameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (value) =>
      ![...value].some(
        (character) =>
          character.charCodeAt(0) <= 32 ||
          character.charCodeAt(0) === 127 ||
          '~^:?*[\\'.includes(character)
      ) &&
      !value.startsWith('-') &&
      !value.startsWith('/') &&
      !value.endsWith('/') &&
      !value.endsWith('.') &&
      !value.includes('..') &&
      !value.includes('@{') &&
      value !== '@' &&
      value.split('/').every((part) => !!part && !part.startsWith('.') && !part.endsWith('.lock'))
  );
export const repositoryPullCreateSchema = repositoryRefSchema
  .extend({
    commandKey: z.string().min(8).max(160),
    title: z.string().trim().min(1).max(256),
    body: z.string().max(60_000).default(''),
    head: repositoryBranchNameSchema,
    base: repositoryBranchNameSchema,
    headCommit: repositoryCommitSchema,
    baseCommit: repositoryCommitSchema,
    draft: z.boolean().default(true)
  })
  .refine((input) => input.head !== input.base, { message: '请选择不同的来源和目标分支。' });
export type RepositoryPullCreate = z.infer<typeof repositoryPullCreateSchema>;
export interface RepositoryPullSubmission {
  id: string;
  provider: RepositoryProvider;
  connectionId: string;
  owner: string;
  repo: string;
  title: string;
  head: string;
  base: string;
  status: 'pending' | 'succeeded' | 'rejected' | 'unknown';
  pull: RepositoryPullView | null;
  revisionChanged: boolean;
  message: string | null;
  createdAt: string;
}
