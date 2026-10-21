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
