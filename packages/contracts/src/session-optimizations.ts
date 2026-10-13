import type { AuthoringRequirementsView } from './authoring-requirements.js';
export interface SessionOptimizationView {
  benchmarkProgress?: import('./evaluation.js').EvaluationProgressView;
  benchmarkEvidence?: import('./evaluation.js').EvaluationEvidenceLink[];
  requirements?: AuthoringRequirementsView;
  id: string;
  kind: 'agent' | 'skill';
  version: number;
  state:
    | 'collecting'
    | 'ready'
    | 'running'
    | 'reviewing'
    | 'adopting'
    | 'adopted'
    | 'no_improvement'
    | 'budget_exhausted'
    | 'failed'
    | 'cancelled';
  origin: { requirement: string };
  baseline?: {
    entityId: string;
    revisionId: string;
    digest: string;
    name: string;
    instruction: string;
  };
  suite?: {
    id: string;
    digest: string;
    developmentCount: number;
    holdoutCount: number;
    repeats: number;
    benchmark?: { name: string; limitations: string[] };
  };
  budget: {
    maxIterations: number;
    maxModelCalls: number;
    /** Null means no total Token budget limit. */
    maxTokens: number | null;
    maxWallTimeMs: number;
  };
  usage: { calls: number; tokens: number; reservedTokens: number; unknownCalls: number };
  candidates: {
    id: string;
    parentId: string | null;
    instruction: string;
    digest: string;
    hypothesis: string;
    development?: OptimizationEvidenceView;
    failure?: string;
  }[];
  baselineEvidence?: OptimizationEvidenceView;
  noSkillEvidence?: OptimizationEvidenceView;
  bestId?: string;
  final?: {
    baseline: OptimizationEvidenceView;
    candidate: OptimizationEvidenceView;
    eligible: boolean;
    reasons: string[];
  };
  review?: { id: string; digest: string; expiresAt: string };
  receipt?: { entityId: string; revisionId: string; digest: string };
  failure?: string;
  cancelRequested: boolean;
}
export interface OptimizationEvidenceView {
  id: string;
  score: number;
  criticalFailures: number;
  trials: {
    id: string;
    caseId: string;
    repeat: number;
    passed: boolean;
    totalTokens: number;
    latencyMs: number;
    modelFingerprint: string;
  }[];
}
export interface SessionOptimizationCatalog {
  skills: { id: string; name: string }[];
  agents: { id: string; name: string }[];
  suites: {
    id: string;
    name: string;
    skillId?: string;
    benchmark?: boolean;
    limitations?: string[];
  }[];
}
