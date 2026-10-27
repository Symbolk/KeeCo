/** Workspace projections. Execution and entity identity remain owned by the trusted host. */
export interface BusinessAnalysisView {
  id: string;
  at: string;
  resourceId: string;
  observationId: string;
  origin: string;
  controls: { role: string; name: string; actionable: boolean }[];
  sources: {
    path: string;
    digest: string;
    language: string;
    facts: { kind: string; name: string; line: number }[];
    diagnostics: string[];
  }[];
}
export interface BusinessExecutionView {
  id: string;
  revision: number;
  cursor: number;
  status:
    | 'ready'
    | 'running'
    | 'blocked'
    | 'unverified'
    | 'unknown'
    | 'awaiting_verification'
    | 'passed'
    | 'failed'
    | 'stopped';
  inputs: Record<string, string>;
  resourceId: string;
  results: {
    step: string;
    status: string;
    reason?: string;
    output?: Record<string, string>;
    observationId?: string;
  }[];
  verification?: { passed: boolean; reason?: string; observationId?: string };
}
export interface BusinessWorkflowView {
  id: string;
  sessionId: string;
  name: string;
  goal: string;
  entryUrl: string;
  version: number;
  analyses: BusinessAnalysisView[];
  revisions: {
    revision: number;
    name?: string;
    goal?: string;
    digest: string;
    steps: { key: string; title: string; kind: string }[];
    parameters: { name: string; description: string }[];
    criteria: string[];
    evidenceIds: string[];
    warnings: string[];
  }[];
  executions: BusinessExecutionView[];
}
