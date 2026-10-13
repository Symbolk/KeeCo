import { createHash } from 'node:crypto';
import type { EvaluationProgressView } from '@keeco/contracts';
export const evaluationDigest = (value: unknown): string => {
  const stable = (v: unknown): string =>
    v === null || typeof v !== 'object'
      ? (JSON.stringify(v) ?? 'null')
      : Array.isArray(v)
        ? `[${v.map(stable).join(',')}]`
        : `{${Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
            .join(',')}}`;
  return `sha256:${createHash('sha256').update(stable(value)).digest('hex')}`;
};
export class EvaluationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export interface EvaluationActor {
  tenantId: string;
  userId: string;
  sessionId: string;
}
export type EvaluationPurpose = 'development' | 'final';
export interface BenchmarkPin {
  plugin: string;
  version: string;
  digest: string;
  configDigest: string;
}
/** key is an upstream protocol identifier, not a KeeCo entity ID. */
export interface BenchmarkTask {
  key: string;
  digest: string;
  environmentDigest: string;
  verifierDigest: string;
  purpose: EvaluationPurpose;
}
export interface EvaluationPlan {
  id: string;
  name: string;
  runnerDigest: string;
  benchmark: string;
  pin: BenchmarkPin;
  digest: string;
  tasks: BenchmarkTask[];
  repeats: number;
  minimumScore: number;
  budget: {
    maxTrials: number;
    maxModelCalls: number;
    maxCallsPerTrial: number;
    maxWallTimeMs: number;
  };
  limitations: string[];
}
export interface EvaluationCandidate {
  mode?: 'with-skill' | 'no-skill';
  digest: string;
  instruction: string;
  snapshotDigest: string;
}
export interface EvaluationArtifact {
  path: string;
  digest: string;
  bytes: number;
}
export interface BenchmarkResult {
  diagnostics?: string[];
  reward: number;
  passed: boolean;
  modelFingerprint: string;
  totalTokens: number;
  artifacts: EvaluationArtifact[];
  runtime: string;
  environment: Record<string, unknown>;
}
export interface EvaluationTrial extends BenchmarkResult {
  id: string;
  taskKey: string;
  taskDigest: string;
  repeat: number;
  latencyMs: number;
}
export interface EvaluationEvidence {
  id: string;
  parentId: string;
  planId: string;
  planDigest: string;
  candidateDigest: string;
  snapshotDigest: string;
  purpose: EvaluationPurpose;
  trials: EvaluationTrial[];
  score: number;
  passed: boolean;
  environmentDigest: string;
  digest: string;
}
export interface DevelopmentFeedback {
  benchmark: string;
  score: number;
  failures: { taskKey: string; reward: number; checks?: string[] }[];
}
export interface EvaluationCallResult {
  content: string;
  totalTokens: number;
  modelFingerprint: string;
}
export type EvaluationModelCall = (
  instructions: string[],
  prompt: string,
  signal?: AbortSignal
) => Promise<EvaluationCallResult>;
export interface BenchmarkContribution {
  key: string;
  pin: BenchmarkPin;
  descriptor: { name: string; kinds: readonly ['skill']; metric: 'reward'; source: string };
  resolve(): Promise<
    Omit<EvaluationPlan, 'id' | 'digest' | 'pin' | 'benchmark' | 'runnerDigest'>[]
  >;
  preflight(plan: EvaluationPlan): Promise<void>;
  executeTrial(input: {
    onPhase?(phase: 'preparing' | 'executing' | 'verifying'): Promise<void>;
    runCandidate: SkillBenchmarkRunner;
    executionId: string;
    task: BenchmarkTask;
    candidate: EvaluationCandidate;
    signal: AbortSignal;
    maxCalls: number;
    call: EvaluationModelCall;
    authorize(): Promise<void>;
  }): Promise<BenchmarkResult>;
}
export interface EvaluationRequest {
  role?: EvaluationProgressView['role'];
  onProgress?(progress: EvaluationProgressView): Promise<void>;
  actor: EvaluationActor;
  parentId: string;
  lineageId: string;
  plan: EvaluationPlan;
  candidate: EvaluationCandidate;
  purpose: EvaluationPurpose;
  signal: AbortSignal;
  /** Fixed selected arms; a final gate cannot be reused for a new candidate. */
  finalCandidates?: string[];
  authorize(): Promise<void>;
  call: EvaluationModelCall;
}
export interface EvaluationPort {
  catalog(): Promise<EvaluationPlan[]>;
  plan(id: string): Promise<EvaluationPlan>;
  evaluate(request: EvaluationRequest): Promise<EvaluationEvidence>;
  developmentFeedback(evidence: EvaluationEvidence): DevelopmentFeedback;
  verifyEvidence(
    plan: EvaluationPlan,
    candidate: EvaluationCandidate,
    evidence: EvaluationEvidence
  ): void;
}
export interface TrialRecord {
  id: string;
  key: string;
  actor: EvaluationActor;
  parentId: string;
  planDigest: string;
  status: 'running' | 'completed' | 'failed';
  evidence?: EvaluationTrial;
  error?: string;
}
export interface EvaluationStore {
  plan(plan: EvaluationPlan): Promise<EvaluationPlan>;
  getPlan(id: string): Promise<EvaluationPlan | undefined>;
  begin(record: TrialRecord, maxTrials: number): Promise<{ fresh: boolean; record: TrialRecord }>;
  finish(record: TrialRecord): Promise<void>;
  reserveCall(record: TrialRecord, maxCalls: number): Promise<void>;
  lockEnvironment(
    parentId: string,
    planDigest: string,
    taskDigest: string,
    environmentDigest: string
  ): Promise<void>;
  exposeDevelopment(
    actor: EvaluationActor,
    tasks: string[],
    parentId: string,
    lineageId: string
  ): Promise<void>;
  deadline(parentId: string, planDigest: string, maxWallTimeMs: number): Promise<number>;
  claimFinal(
    actor: EvaluationActor,
    lineageId: string,
    taskDigests: string[],
    parentId: string,
    candidates: string[]
  ): Promise<void>;
}

export type SkillBenchmarkRunner = (input: {
  candidate: EvaluationCandidate;
  prompt: string;
  workspace: unknown;
  signal: AbortSignal;
  maxCalls: number;
  call: EvaluationModelCall;
  authorize(): Promise<void>;
  execute(command: string): Promise<Record<string, unknown>>;
  onTrace(record: unknown): void;
}) => Promise<{ runtime: string; totalTokens: number; modelFingerprint: string }>;
