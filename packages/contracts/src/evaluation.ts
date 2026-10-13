/** Observation only: these fields never grant execution or publication authority. */
export interface EvaluationProgressView {
  phase:
    'preparing' | 'executing' | 'verifying' | 'proposing' | 'completed' | 'failed' | 'cancelled';
  purpose: 'development' | 'final';
  role: 'no-skill' | 'baseline' | 'candidate';
  completed: number;
  total: number;
  taskKey?: string;
  repeat?: number;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  errorCode?: string;
  stoppedAtPhase?: EvaluationProgressView['phase'];
  passed?: boolean;
}
export interface EvaluationEvidenceLink {
  id: string;
  label: string;
  score: number;
  passed: boolean;
  url: string;
  purpose?: 'development' | 'final';
  planDigest?: string;
  passedCount?: number;
  totalCount?: number;
}
export interface EvaluationEvidenceView {
  id: string;
  name: string;
  purpose: 'development' | 'final';
  score: number;
  passed: boolean;
  digest: string;
  planDigest: string;
  candidateDigest: string;
  environmentDigest: string;
  plugin: string;
  version: string;
  codeDigest: string;
  runnerDigest: string;
  integrity: 'verified';
  limitations: string[];
  trials: {
    id: string;
    taskKey: string;
    repeat: number;
    reward: number;
    passed: boolean;
    latencyMs: number;
    totalTokens: number;
    modelFingerprint: string;
    runtime: string;
    environment?: Record<string, string>;
    checks: string[];
    artifacts: { name: string; digest: string; bytes: number }[];
  }[];
}
