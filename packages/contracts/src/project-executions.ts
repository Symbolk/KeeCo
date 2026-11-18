import { z } from 'zod';

/** Source transport limits apply before staging and again inside each sandbox. */
export const projectSourceLimits = {
  entries: 64_000,
  files: 32_000,
  fileBytes: 16 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024
} as const;

export interface ProjectCommandOutput {
  text: string;
  totalBytes: number;
  truncated: boolean;
}
export interface ProjectCommandResult {
  /** Matched the bytes and modes read back inside the snapshot runner before successful execution. */
  verifiedSourceDigest?: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  canceled: boolean;
  durationMs: number;
  image: string;
  /** Requested dependency inputs, not a claim that preparation or the command succeeded. */
  dependencySnapshot?: {
    manager: 'npm';
    root: string;
    digest: string;
    policy: 'npm-ci-offline-ignore-scripts-v1';
  };
  stdout: ProjectCommandOutput;
  stderr: ProjectCommandOutput;
  workspace?: {
    conflicts: { path: string; reason: string }[];
    rejected: { path: string; reason: string }[];
    skippedOversized: string[];
    skippedInvalid: string[];
    scanTruncated: boolean;
  };
}
export interface ProjectExecutionRecord {
  id: string;
  projectId: string;
  sessionId: string;
  command: string[];
  cwd: string;
  sourceDigest: string;
  sandboxBackend?: 'docker' | 'seatbelt' | 'bubblewrap';
  sourceSnapshotVersion?: 'code-tree-v2' | 'managed-code-tree-v1';
  excluded: string[];
  status: 'running' | 'completed' | 'failed' | 'interrupted';
  startedAt: string;
  completedAt: string | null;
  result: ProjectCommandResult | null;
  error?: string;
  sourceCurrent?: boolean | null;
}
export interface ProjectExecutionReview {
  sourceDigest: string;
  executionPolicy: string;
  executions: ProjectExecutionRecord[];
  /** Opaque position for the next, older page. Owned records remain independently authorized. */
  nextCursor: string | null;
}
const executionId = z.uuidv7().refine((value) => value === value.toLowerCase());
export const projectExecutionQuerySchema = z
  .strictObject({
    before: executionId.optional(),
    executionId: executionId.optional()
  })
  .refine((query) => !(query.before && query.executionId), {
    message: '分页位置与指定执行记录不能同时使用。'
  });
export type ProjectExecutionQuery = z.infer<typeof projectExecutionQuerySchema>;
