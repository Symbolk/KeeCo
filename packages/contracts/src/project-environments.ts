import { z } from 'zod';
import { projectFilePathSchema } from './projects.js';

export const projectEnvironmentQuerySchema = z.strictObject({
  // Reviews return an empty root for the project itself; that value must round-trip.
  root: z.union([z.literal(''), projectFilePathSchema]).optional()
});
export const projectEnvironmentPrepareSchema = projectEnvironmentQuerySchema.extend({
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/)
});
export const projectEnvironmentStartSchema = projectEnvironmentPrepareSchema.extend({
  commandKey: z.string().min(1).max(200)
});
export interface ProjectEnvironmentCache {
  bytes: number;
  archives: number;
  limitBytes: number;
  preparing: ProjectEnvironmentRecord[];
}
export interface ProjectEnvironmentRecord {
  id: string;
  projectId: string;
  root: string;
  manager: 'npm';
  digest: string;
  status: 'preparing' | 'prepared' | 'failed' | 'interrupted' | 'cleared';
  startedAt: string;
  completedAt: string | null;
  packageCount: number;
  totalBytes: number;
  error: string | null;
}
export interface ProjectEnvironmentReview {
  root: string;
  manager: 'npm';
  digest: string;
  packageCount: number;
  registry: 'https://registry.npmjs.org';
  record: ProjectEnvironmentRecord | null;
  current: boolean;
  installationPolicy: 'offline-ignore-scripts';
}
