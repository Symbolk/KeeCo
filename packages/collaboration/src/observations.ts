/** Public read projections. Native Run/Call and usage ledgers remain authoritative. */
export interface CollaborationReadActor {
  tenantId: string;
  userId: string;
}

export interface CollaborationUsageView {
  collaborationId: string;
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  runsCount: number;
  /** Billed micro-units are never combined across currencies. */
  currency: string | null;
  meteredRequests: number;
  unpricedRequests: number;
  pendingRequests: number;
  unmeteredAttempts: number;
}

export interface CollaborationActivity {
  activityId: string;
  parentActivityId: string;
  revision: number;
  scope: 'run' | 'step';
  sequence?: number;
  kind: 'analysis' | 'tool';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  subject: string;
  operation?: string;
  startedAt?: string;
  completedAt?: string;
  details?: { label: string; items: { label: string; text: string }[][] }[];
}

export interface CollaborationActivityItem {
  eventSequence: number;
  epoch: number;
  scope: 'run' | 'step';
  stepId?: string;
  turn?: number;
  sequence?: number;
  activity: CollaborationActivity;
  occurredAt: string;
}

export interface CollaborationActivityPage {
  activities: CollaborationActivityItem[];
  nextBefore: number;
  hasMore: boolean;
}

export interface CollaborationObservedStep {
  /** The native task ID, not a synthetic planner step. */
  id: string;
  role: 'delegate';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  agentName: string;
  attempt: number;
  dependsOn: string[];
  agentLoop: {
    status: CollaborationObservedStep['status'];
    turns: { number: number; steps: CollaborationActivity[] }[];
  };
}

export interface CollaborationRunObservation {
  steps: CollaborationObservedStep[];
  activities: CollaborationActivity[];
  /** Durable Office receipts for this run, independent of the hot activity window. */
  officeEvidence: {
    totalCalls: number;
    truncated: boolean;
    receipts: Array<{
      callId: string;
      operation: string;
      documentId: string;
      version: number;
      digest: string;
      format: string;
    }>;
  };
  activityWindow: {
    epoch: number;
    retained: number;
    hasEarlier: boolean;
    historyCursor?: string;
  };
  usage: {
    tokens: number;
    promptTokens: number;
    completionTokens: number;
    costMicros: number;
    maxTokens: number;
    maxCostMicros: number;
    handoffs: number;
    replans: number;
    modelCalls: number;
    toolCalls: number;
    attempts: number;
    currency: string | null;
    unpricedRequests: number;
    unmeteredAttempts: number;
  };
}

export class CollaborationObservationError extends Error {
  constructor(readonly code: 'usage_currency_mismatch' | 'observation_number_overflow') {
    super(code);
  }
}

export interface CollaborationObservations {
  usage(
    actor: CollaborationReadActor,
    collaborationId: string
  ): Promise<CollaborationUsageView | null>;
  activities(
    actor: CollaborationReadActor,
    input: {
      collaborationId: string;
      runId: string;
      before: number;
      beforeActivityId: string;
      limit: number;
    }
  ): Promise<CollaborationActivityPage | null>;
  /** Internal projection maintenance; errors cannot change execution outcomes. */
  refresh(runId: string): Promise<void>;
  /** Internal view, used only after transport authorization. */
  runView(runId: string): Promise<CollaborationRunObservation | null>;
}
