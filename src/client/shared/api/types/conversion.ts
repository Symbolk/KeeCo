export type ConversionTargetKind = 'agent' | 'skill' | 'plugin' | 'workflow';

export type ConversionJobStatus =
  | 'queued'
  | 'admitted'
  | 'running'
  | 'waiting_product'
  | 'waiting_approval'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ConversionRoute = 'platform_native' | 'external_workspace';

export interface ConversionJobEvent {
  kind: string;
  seq: number;
  terminal: boolean;
  occurredAt: string;
  runId?: string;
  taskId?: string;
  agentId?: string;
  text?: string;
  toolName?: string;
  filePath?: string;
}

export interface ConversionJob {
  id: string;
  targetKind: ConversionTargetKind;
  status: ConversionJobStatus;
  prompt: string;
  experience?: ExperienceSnapshot;
  events: ConversionJobEvent[];
  createdAt: string;
  updatedAt: string;
  taskId?: string;
  runId?: string;
  agentId?: string;
  collaborationId?: string;
  grantId?: string;
  route?: ConversionRoute;
  reasonCode?: string;
  policyRevisionId?: string;
  policyDigest?: string;
  agentSlotBindingRef?: string;
  authoringPluginKey?: string;
  externalExecution?: {
    taskId?: string;
    queueId?: string;
    runId?: string;
    traceId?: string;
  };
  resultText?: string;
  sandboxId?: string;
  serviceName?: string;
  productId?: string;
  productName?: string;
  productRevision?: string;
  writeReceipt?: {
    operationId: string;
    idempotencyKey?: string;
    definitionDigest?: string;
    occurredAt?: string;
  };
  lastError?: string;
}

export interface ConversionJobRequest {
  targetKind: ConversionTargetKind;
  prompt: string;
  attachmentIds?: string[];
  sandboxId?: string;
  serviceName?: string;
  idempotencyKey?: string;
  experience?: { matterId: string; expectedDigest: string };
}

export interface ExperienceSnapshot {
  version: 1;
  id: string;
  digest: string;
  tenantId: string;
  ownerUserId: string;
  matterId: string;
  rowVersion: number;
  factRevision: number;
  title: string;
  description: string;
  memory: string;
  memoryRevision: number;
  goals: Array<{
    goalId: string;
    runId: string;
    checkpointVersion: number;
    goalRevision: number;
    goalDigest: string;
    bindingId: string;
    bindingRevision: number;
    bindingDigest: string;
    criteria: string[];
  }>;
  acceptance: {
    eventId: string;
    sequence: number;
    actorId: string;
    occurredAt: string;
    summary: string;
    evidenceRefs: string[];
  };
}

export interface PrivateSkillDraft {
  skillId: string;
  revision: number;
  sourceRef: string;
  sourceDigest: string;
  content: string;
  contentDigest: string;
  updatedAt: string;
}
