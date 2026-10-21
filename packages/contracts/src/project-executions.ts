export interface ProjectCommandOutput {
  text: string;
  totalBytes: number;
  truncated: boolean;
}
export interface ProjectCommandResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  canceled: boolean;
  durationMs: number;
  image: string;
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
}
