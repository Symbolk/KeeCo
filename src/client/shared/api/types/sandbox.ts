export interface SandboxSummary {
  id: string;
  tenantId: string;
  ownerUserId: string;
  templateId: string;
  desiredPowerState: string;
  desiredGeneration: number;
  desiredRevisionId: string;
  appliedGeneration: number;
  appliedRevisionId?: string | null;
  observedGeneration: number;
  observedRevisionId?: string | null;
  activeOperationId?: string | null;
  placementId?: string | null;
  routeGeneration: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxCondition {
  id: string;
  type: string;
  status: string;
  reasonCode: string;
  message: string;
  observedGeneration: number;
  observedRevisionId: string;
  lastTransitionAt: string;
}

export interface SandboxOperationSummary {
  id: string;
  sandboxId: string;
  type: string;
  phase: string;
  attempt: number;
  reasonCode: string;
  errorSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxDetail {
  sandbox: SandboxSummary;
  activeOperation?: SandboxOperationSummary | null;
  conditions: SandboxCondition[];
}

export interface SandboxFleetPage {
  items: SandboxDetail[];
  nextCursor?: string;
}

export interface SandboxDiagnosisFinding {
  id: string;
  sandboxId: string;
  severity: string;
  scope: string;
  reasonCode: string;
  summary: string;
  repairability: string;
  recommendedAction: string;
  dataImpact: string;
  trafficImpact: string;
  securityImpact: string;
}

export interface SandboxDiagnosticBundle {
  id: string;
  tenantId: string;
  sandboxId: string;
  desiredGeneration: number;
  observedGeneration: number;
  desiredRevisionId: string;
  observedRevisionId: string;
  findings: SandboxDiagnosisFinding[];
  redacted: boolean;
  createdAt: string;
}

export interface SandboxRepairPreview {
  planId: string;
  sandboxId: string;
  scope: string;
  allowed: boolean;
  reasonCode: string;
  requiresReview: boolean;
  dataImpact: string;
  trafficImpact: string;
  deletesDataRef: boolean;
}

export interface SandboxFleetOperationPlan {
  id: string;
  tenantId: string;
  mode: string;
  affectedCount: number;
  canaryCount: number;
  waveSize: number;
  failureThreshold: number;
  paused: boolean;
  reasonCode: string;
  impactSummary: string;
  requiresApproval: boolean;
  createdAt: string;
}

export interface WorkspaceSandboxStatus {
  tenantId: string;
  ownerUserId: string;
  sandboxId?: string | null;
  state: string;
  desiredPowerState?: string | null;
  desiredGeneration?: number | null;
  observedGeneration?: number | null;
  desiredRevisionId?: string | null;
  observedRevisionId?: string | null;
  activeOperationId?: string | null;
  reasonCode?: string | null;
}
