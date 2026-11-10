import { z } from 'zod';
import { projectFilePathSchema } from './projects.js';

export interface ProjectRecoveryEntry {
  path: string;
  kind: 'file' | 'directory' | 'missing' | 'unsupported';
  size: number;
  reason: string;
}
export interface ProjectRecoveryReview {
  available: boolean;
  /** The workspace is executing or being inspected; entries are not authoritative yet. */
  pending?: boolean;
  revision: string;
  entries: ProjectRecoveryEntry[];
  truncated: boolean;
}
export interface ProjectRecoveryFile {
  revision: string;
  entry: ProjectRecoveryEntry;
  execution: { text: string | null; truncated: boolean };
  current: { text: string | null; version: number; truncated: boolean } | null;
}
export const projectRecoveryResolveSchema = z.strictObject({
  path: projectFilePathSchema,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(['keep-project', 'use-execution', 'save-copy']),
  destination: projectFilePathSchema.optional(),
  expectedVersion: z.number().int().nonnegative().optional()
});
export type ProjectRecoveryResolve = z.infer<typeof projectRecoveryResolveSchema>;
